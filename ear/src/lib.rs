//! 기기 안에서 도는 한국어 음성 인식기.
//! 소리 자르기 → 로그 멜 특징 → zipformer transducer 해독까지 전부 여기서 하고, 바깥에는 C 함수만 내보낸다.
use rten::{Model, ModelOptions, NodeId, RunOptions, Value};
use rten_tensor::prelude::*;
use rten_tensor::NdTensor;
use std::{error::Error, f32::consts::PI, ops::Range};

const RATE: usize = 16000;
const WIN: usize = 400;
const HOP: usize = 160;
const FFT: usize = 512;
const MELS: usize = 80;
const DIM: usize = 512;

type Res<T> = Result<T, Box<dyn Error>>;

fn mel(f: f32) -> f32 {
    1127.0 * (1.0 + f / 700.0).ln()
}

/// Kaldi 방식 로그 멜 특징 (snip_edges=false)
struct Fbank {
    window: Vec<f32>,
    banks: Vec<(usize, Vec<f32>)>,
    twiddle: Vec<(f32, f32)>,
}

impl Fbank {
    fn new() -> Self {
        let window = (0..WIN).map(|i| (0.5 - 0.5 * (2.0 * PI * i as f32 / (WIN - 1) as f32).cos()).powf(0.85)).collect();
        let twiddle = (0..FFT / 2).map(|i| (-2.0 * PI * i as f32 / FFT as f32).sin_cos()).map(|(s, c)| (c, s)).collect();
        let (lo, hi) = (mel(20.0), mel(RATE as f32 / 2.0 - 400.0));
        let step = (hi - lo) / (MELS + 1) as f32;
        let banks = (0..MELS)
            .map(|b| {
                let left = lo + b as f32 * step;
                let (mid, right) = (left + step, left + 2.0 * step);
                let mut from = 0;
                let mut weights = vec![];
                for k in 0..FFT / 2 {
                    let m = mel((k * RATE) as f32 / FFT as f32);
                    if m > left && m < right {
                        if weights.is_empty() {
                            from = k;
                        }
                        weights.push(if m <= mid { (m - left) / step } else { (right - m) / step });
                    }
                }
                (from, weights)
            })
            .collect();
        Fbank { window, banks, twiddle }
    }

    fn fft(&self, x: &mut [(f32, f32); FFT]) {
        let mut j = 0;
        for i in 1..FFT {
            let mut bit = FFT >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            if i < j {
                x.swap(i, j);
            }
        }
        let mut len = 2;
        while len <= FFT {
            let half = len / 2;
            for block in x.chunks_exact_mut(len) {
                let (a, b) = block.split_at_mut(half);
                for (k, (a, b)) in a.iter_mut().zip(b).enumerate() {
                    let (c, s) = self.twiddle[k * FFT / len];
                    let t = (b.0 * c - b.1 * s, b.0 * s + b.1 * c);
                    *b = (a.0 - t.0, a.1 - t.1);
                    *a = (a.0 + t.0, a.1 + t.1);
                }
            }
            len *= 2;
        }
    }

    fn compute(&self, pcm: &[f32]) -> Vec<f32> {
        let n = pcm.len() as isize;
        let frames = (pcm.len() + HOP / 2) / HOP;
        let mut out = Vec::with_capacity(frames * MELS);
        let mut frame = [0f32; WIN];
        for t in 0..frames {
            let start = (t * HOP + HOP / 2) as isize - (WIN / 2) as isize;
            for (i, v) in frame.iter_mut().enumerate() {
                let mut p = start + i as isize;
                while p < 0 || p >= n {
                    p = if p < 0 { -p - 1 } else { 2 * n - 1 - p };
                }
                *v = pcm[p as usize];
            }
            let mean = frame.iter().sum::<f32>() / WIN as f32;
            frame.iter_mut().for_each(|v| *v -= mean);
            let mut x = [(0f32, 0f32); FFT];
            for i in 0..WIN {
                x[i].0 = (frame[i] - 0.97 * frame[i.saturating_sub(1)]) * self.window[i];
            }
            self.fft(&mut x);
            out.extend(self.banks.iter().map(|(from, w)| {
                let e: f32 = w.iter().zip(&x[*from..]).map(|(w, (re, im))| w * (re * re + im * im)).sum();
                e.max(f32::EPSILON).ln()
            }));
        }
        out
    }
}

/// 7~15초마다 가장 조용한 지점에서 자르고, 소리가 없는 구간은 버린다
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn split(pcm: &[f32]) -> Vec<Range<usize>> {
    let step = RATE / 10;
    let rms: Vec<f32> = pcm.chunks(step).map(|c| (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32).sqrt()).collect();
    let (mut a, mut out) = (0, vec![]);
    while a < rms.len() {
        let b = if rms.len() - a > 150 {
            (a + 70..a + 150).min_by(|&i, &j| rms[i].total_cmp(&rms[j])).unwrap()
        } else {
            rms.len()
        };
        if rms[a..b].iter().any(|&v| v > 0.004) {
            out.push(a * step..(b * step).min(pcm.len()));
        }
        a = b;
    }
    out
}

struct Net {
    model: Model,
    inputs: Vec<NodeId>,
    output: NodeId,
}

impl Net {
    fn new(data: &'static [u8], inputs: &[&str], output: &str) -> Res<Net> {
        let model = ModelOptions::with_all_ops().load_static_slice(data)?;
        let inputs = inputs.iter().map(|n| model.node_id(n)).collect::<Result<_, _>>()?;
        let output = model.node_id(output)?;
        Ok(Net { model, inputs, output })
    }

    fn run(&self, values: Vec<Value>) -> Res<Vec<f32>> {
        let inputs = self.inputs.iter().copied().zip(values.into_iter().map(Into::into)).collect();
        let [out] = self.model.run_n(inputs, [self.output], None::<RunOptions>)?;
        let out: rten_tensor::Tensor<f32> = out.try_into()?;
        Ok(out.to_vec())
    }
}

pub struct Ear {
    fbank: Fbank,
    encoder: Net,
    decoder: Net,
    joiner: Net,
    tokens: Vec<String>,
}

impl Ear {
    pub fn new(enc: &'static [u8], dec: &'static [u8], join: &'static [u8], tokens: &str) -> Res<Ear> {
        Ok(Ear {
            fbank: Fbank::new(),
            encoder: Net::new(enc, &["x", "x_lens"], "encoder_out")?,
            decoder: Net::new(dec, &["y"], "decoder_out")?,
            joiner: Net::new(join, &["encoder_out", "decoder_out"], "logit")?,
            tokens: tokens.lines().filter_map(|l| l.rsplit_once(' ')).map(|(t, _)| t.replace('▁', " ")).collect(),
        })
    }

    fn predict(&self, hyp: &[i32]) -> Res<Vec<f32>> {
        self.decoder.run(vec![NdTensor::from_data([1, 2], hyp[hyp.len() - 2..].to_vec()).into()])
    }

    pub fn hear(&self, pcm: &[f32]) -> Res<String> {
        let feats = self.fbank.compute(pcm);
        let frames = feats.len() / MELS;
        if frames < 20 {
            return Ok(String::new());
        }
        let hidden = self.encoder.run(vec![
            NdTensor::from_data([1, frames, MELS], feats).into(),
            NdTensor::from_data([1], vec![frames as i32]).into(),
        ])?;
        let mut hyp = vec![0i32, 0];
        let mut state = self.predict(&hyp)?;
        for h in hidden.chunks_exact(DIM) {
            let logit = self.joiner.run(vec![
                NdTensor::from_data([1, DIM], h.to_vec()).into(),
                NdTensor::from_data([1, DIM], state.clone()).into(),
            ])?;
            let best = logit.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).map_or(0, |(i, _)| i as i32);
            // 0 = 빈칸, 2 = 모르는 글자
            if best != 0 && best != 2 {
                hyp.push(best);
                state = self.predict(&hyp)?;
            }
        }
        Ok(hyp[2..].iter().filter_map(|&i| self.tokens.get(i as usize)).map(String::as_str).collect::<String>().trim().into())
    }
}

/// 웹 워커가 부르는 함수들. 워커 하나, 스레드 하나에서만 쓴다.
#[cfg(target_arch = "wasm32")]
mod ffi {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct State {
        ear: Option<Ear>,
        pcm: Vec<f32>,
        cuts: Vec<Range<usize>>,
        text: String,
    }
    thread_local!(static S: RefCell<State> = RefCell::default());

    /// 4바이트 정렬된 빈 버퍼. 소유권은 load/begin으로 넘어간다.
    #[no_mangle]
    pub extern "C" fn alloc(words: usize) -> *mut f32 {
        Box::leak(vec![0f32; words].into_boxed_slice()).as_mut_ptr()
    }

    unsafe fn bytes(p: *const u8, n: usize) -> &'static [u8] {
        std::slice::from_raw_parts(p, n)
    }

    fn report(s: &mut State, r: Res<String>) -> i32 {
        let ok = r.is_ok();
        s.text = r.unwrap_or_else(|e| e.to_string());
        if ok { 1 } else { 0 }
    }

    /// # Safety
    /// 네 버퍼 모두 `alloc`으로 받은 것이고 다시 쓰지 않아야 한다.
    #[no_mangle]
    pub unsafe extern "C" fn load(e: *const u8, en: usize, d: *const u8, dn: usize, j: *const u8, jn: usize, t: *const u8, tn: usize) -> i32 {
        S.with_borrow_mut(|s| {
            let ear = std::str::from_utf8(bytes(t, tn)).map_err(Into::into).and_then(|t| Ear::new(bytes(e, en), bytes(d, dn), bytes(j, jn), t));
            let r = ear.map(|e| {
                s.ear = Some(e);
                String::new()
            });
            report(s, r)
        })
    }

    /// 소리를 넘겨받아 자르고 조각 수를 돌려준다.
    /// # Safety
    /// `p`는 `alloc(n)`으로 받은 버퍼여야 한다.
    #[no_mangle]
    pub unsafe extern "C" fn begin(p: *mut f32, n: usize) -> usize {
        S.with_borrow_mut(|s| {
            s.pcm = Vec::from_raw_parts(p, n, n);
            s.cuts = split(&s.pcm);
            s.cuts.len()
        })
    }

    #[no_mangle]
    pub extern "C" fn second(i: usize) -> usize {
        S.with_borrow(|s| s.cuts[i].start / RATE)
    }

    #[no_mangle]
    pub extern "C" fn hear(i: usize) -> i32 {
        S.with_borrow_mut(|s| {
            let r = match &s.ear {
                Some(ear) => ear.hear(&s.pcm[s.cuts[i].clone()]),
                None => Err("not loaded".into()),
            };
            report(s, r)
        })
    }

    #[no_mangle]
    pub extern "C" fn text_ptr() -> *const u8 {
        S.with_borrow(|s| s.text.as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn text_len() -> usize {
        S.with_borrow(|s| s.text.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_long_audio_and_drops_silence() {
        let mut pcm = vec![0.1f32; RATE * 40];
        pcm.extend(vec![0.0; RATE * 20]);
        let cuts = split(&pcm);
        assert!(cuts.iter().all(|c| c.len() <= RATE * 15 && c.start < RATE * 40));
        assert!(cuts.len() >= 3);
    }

    /// EAR_DIR에 모델 폴더를 주면 정답 문장과 비교한다
    #[test]
    fn hears_korean() {
        let Ok(dir) = std::env::var("EAR_DIR") else { return };
        let read = |f: &str| -> &'static [u8] { Box::leak(std::fs::read(format!("{dir}/{f}")).unwrap().into_boxed_slice()) };
        let ear = Ear::new(read("encoder-epoch-99-avg-1.int8.onnx"), read("decoder-epoch-99-avg-1.int8.onnx"), read("joiner-epoch-99-avg-1.int8.onnx"), std::str::from_utf8(read("tokens.txt")).unwrap()).unwrap();
        for (i, want) in ["그는 괜찮은 척하려고 애쓰는 것 같았다.", "지하철에서 다리를 벌리고 앉지 마라."].iter().enumerate() {
            let wav = read(&format!("test_wavs/{i}.wav"));
            let pcm: Vec<f32> = wav[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
            assert_eq!(&ear.hear(&pcm).unwrap(), want);
        }
    }
}
