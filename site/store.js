// 이 브라우저 안에만 저장하는 창고(IndexedDB)와 Gemini 연결
const Store = (() => {
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error || new Error('저장 실패')); });
  const urls = new Map(), id = () => 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let d;
  const tx = (names, mode = 'readwrite') => d.transaction(names, mode);
  return {
    async open() {
      const o = indexedDB.open('recipe-book', 1);
      o.onupgradeneeded = () => { o.result.createObjectStore('recipes'); o.result.createObjectStore('files'); };
      d = await req(o);
      const s = tx('files', 'readonly').objectStore('files'), keys = req(s.getAllKeys()), blobs = req(s.getAll());
      const [k, b] = [await keys, await blobs]; k.forEach((x, i) => urls.set(x, URL.createObjectURL(b[i])));
    },
    async all() { const s = tx('recipes', 'readonly').objectStore('recipes'), k = req(s.getAllKeys()), v = req(s.getAll()); const [ks, vs] = [await k, await v]; return ks.map((id, i) => ({...vs[i], id})); },
    async set(key, value) { const t = tx('recipes'); t.objectStore('recipes').put(value, key); await done(t); },
    async del(key) { const t = tx('recipes'); t.objectStore('recipes').delete(key); await done(t); },
    async addFile(blob, key = id()) { const b = new Blob([await blob.arrayBuffer()], {type: blob.type}), t = tx('files'); t.objectStore('files').put(b, key); await done(t); urls.set(key, URL.createObjectURL(b)); return key; },
    async delFile(key) { const t = tx('files'); t.objectStore('files').delete(key); await done(t); URL.revokeObjectURL(urls.get(key)); urls.delete(key); },
    file: key => req(tx('files', 'readonly').objectStore('files').get(key)),
    has: key => urls.has(key),
    url: key => urls.get(key) || '',
  };
})();

const Gemini = (() => {
  const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/', MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'], KEY = 'recipe.geminiKey';
  const read = () => { try { return localStorage.getItem(KEY) || JSON.parse(sessionStorage.getItem('jarvis.keys') || '{}').geminiKey || ''; } catch { return ''; } };
  const b64 = blob => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result.split(',')[1]); f.onerror = rej; f.readAsDataURL(blob); });
  async function call(body, {signal, key = read(), onModel, light = false, patience = 20000} = {}) {
    let last;
    const models = light ? [...MODELS.slice(1), MODELS[0]] : MODELS; // 사진 고르기는 빠른 모델부터
    for (const model of models) {
      onModel?.(model);
      // 대답이 늦으면 다음 모델로 넘어간다. 마지막 모델은 더 기다린다
      let r, v, slow = false; const ctl = new AbortController(), stop = () => ctl.abort();
      if (signal?.aborted) throw {code: 'cancelled'}; signal?.addEventListener('abort', stop);
      const timer = setTimeout(() => { slow = true; stop(); }, model === models.at(-1) ? 120000 : patience);
      try { r = await fetch(BASE + model + ':generateContent', {method: 'POST', signal: ctl.signal, headers: {'content-type': 'application/json', 'x-goog-api-key': key}, body: JSON.stringify(body)}); v = await r.json().catch(e => { if (ctl.signal.aborted) throw e; return {}; }); }
      catch (e) { if (signal?.aborted) throw {code: 'cancelled'}; if (!slow) throw {code: 'network'}; last = {code: 'busy'}; continue; }
      finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
      if (r.ok) return v;
      const msg = v.error?.message || '', bad = JSON.stringify(v.error?.details || '').includes('API_KEY') || r.status === 401;
      if (bad) throw {code: 'key'};
      if (r.status === 400 || r.status === 403) throw {code: 'request', message: msg};
      last = {code: r.status === 429 ? 'limit' : 'busy', message: msg}; // 404, 429, 5xx는 다음 모델로
    }
    throw last;
  }
  return {
    get key() { return read(); },
    set key(k) { try { k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY); } catch {} },
    test: key => call({contents: [{role: 'user', parts: [{text: '"네"라고만 답해.'}]}]}, {key}),
    async json(prompt, {images = [], youtube = [], label = false, light = false, signal, onModel}) {
      const parts = [...youtube.map(u => ({fileData: {fileUri: u}})), ...(await Promise.all(images.map(async (b, i) => [...(label ? [{text: `사진 ${i + 1}`}] : []), {inlineData: {mimeType: b.type, data: await b64(b)}}]))).flat(), {text: prompt}];
      const v = await call({contents: [{role: 'user', parts}], generationConfig: {responseMimeType: 'application/json', ...(youtube.length ? {mediaResolution: 'MEDIA_RESOLUTION_LOW'} : {})}}, {signal, onModel, light, patience: youtube.length ? 75000 : light ? 25000 : 45000});
      const text = (v.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (!text) throw {code: v.promptFeedback?.blockReason ? 'blocked' : 'empty'};
      try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw {code: 'json'}; }
    },
  };
})();
