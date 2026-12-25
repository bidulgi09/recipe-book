// 러스트로 만든 음성 인식기(ear.wasm)를 부르는 얇은 연결부. 모델: k2-fsa zipformer-korean-2024-06-24 (Apache-2.0)
let x;
const put = src => { const p = x.alloc(Math.ceil(src.byteLength / 4)); new Uint8Array(x.memory.buffer).set(new Uint8Array(src.buffer, src.byteOffset, src.byteLength), p); return p; };
const text = () => new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.text_ptr(), x.text_len()));
const check = ok => { if (!ok) throw new Error(text()); };

onmessage = async ({data: m}) => {
  try {
    if (m.type === 'init') {
      const {instance} = await WebAssembly.instantiate(m.wasm, {});
      x = instance.exports;
      check(x.load(...[m.enc, m.dec, m.join, m.tokens].flatMap(b => [put(b), b.byteLength])));
      postMessage({type: 'ready'});
    } else {
      const n = x.begin(put(m.pcm), m.pcm.length), out = [];
      for (let i = 0; i < n; i++) {
        check(x.hear(i));
        const t = text();
        if (t) out.push({t: x.second(i), text: t});
        postMessage({type: 'progress', p: (i + 1) / n, text: t});
      }
      postMessage({type: 'done', out});
    }
  } catch (e) { postMessage({type: 'error', message: String(e?.message || e)}); }
};
