// 가상 휴대폰에서 앱을 켜고 공유 받기, 화면 캡처, 유튜브 장면 캡처, 백업 저장을 확인한다.
const {_android} = require('playwright'), {execSync} = require('child_process'), fs = require('fs');
const PKG = 'io.github.bidulgi09.recipebook', sh = c => execSync(`adb shell "${c}"`).toString(), wait = ms => new Promise(f => setTimeout(f, ms));
const results = {}, ok = (k, v, note = '') => { results[k] = v; console.log(v ? 'OK  ' : 'FAIL', k, note); };
const snap = (name, w = 270) => { try { fs.writeFileSync(name + '.png', execSync('adb exec-out screencap -p', {maxBuffer: 3e7})); execSync(`convert ${name}.png -resize ${w}x -quality 60 ${name}.jpg`); console.log(`IMG ${name} ${fs.readFileSync(name + '.jpg').toString('base64')}`); } catch (e) { console.log('no snap', e.message); } };
(async () => {
  const [device] = await _android.devices(); device.setDefaultTimeout(60000);
  execSync('adb install -r build/recipe-book.apk');
  sh(`am start -n ${PKG}/.MainActivity`);
  const page = await (await device.webView({pkg: PKG})).page(); page.setDefaultTimeout(60000);
  page.on('pageerror', e => console.log('PAGEERR', String(e))); page.on('console', m => console.log('LOG', m.text().slice(0, 200)));
  await page.waitForFunction(() => typeof Native !== 'undefined' && Native.port && list); ok('통로', true, await page.evaluate(() => navigator.userAgent));
  sh(`am start -a android.intent.action.SEND -t text/plain -n ${PKG}/.MainActivity --es android.intent.extra.TEXT 'https://youtu.be/SjRKN-_V_lM?si=abc'`);
  await page.waitForSelector('#links'); ok('공유 받기', (await page.inputValue('#links')).includes('SjRKN-_V_lM')); snap('share');
  const px = await page.evaluate(async () => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:40px;top:120px;width:200px;height:100px;background:#c81e32;z-index:9'; document.body.append(d); await new Promise(f => setTimeout(f, 800)); const b = await Native.shot(d.getBoundingClientRect()); d.remove(); if (!b) return null; const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d'); g.drawImage(b, 0, 0); return [b.width, b.height, ...[[3, 3], [b.width - 4, b.height - 4]].flatMap(p => [...g.getImageData(...p, 1, 1).data.slice(0, 3)])]; });
  ok('화면 캡처', !!px && Math.abs(px[2] - 200) < 12 && Math.abs(px[3] - 30) < 12 && Math.abs(px[5] - 200) < 12, String(px));
  await page.evaluate(async () => { await Store.set('rtest', clean({title: '참치김치찌개', tags: ['찌개'], ingredients: [], links: ['https://youtu.be/SjRKN-_V_lM'], created: 1, steps: [['김치', 2], ['참치', 15], ['두부', 25]].map(([title, t], i) => ({title, text: '시험', v: 'yt:SjRKN-_V_lM', t, after: i ? [i - 1] : []}))})); await load(); go('rtest'); });
  await page.click('text=영상에서 장면 캡처하기'); await wait(9000); snap('youtube');
  await page.waitForFunction(() => /장면/.test($('#toast').textContent) && !$('#toast').hidden, null, {timeout: 70000}).catch(() => {});
  const got = await page.evaluate(async () => { const r = list.find(r => r.id === 'rtest'), out = []; for (const s of r.steps) out.push(s.photo ? await toData(await Store.file(s.photo)) : ''); return [$('#toast').textContent, out]; });
  got[1].forEach((d, i) => { if (d) { fs.writeFileSync(`s${i}.jpg`, Buffer.from(d.split(',')[1], 'base64')); execSync(`convert s${i}.jpg -resize 320x -quality 60 t${i}.jpg`); console.log(`IMG step${i} ${fs.readFileSync(`t${i}.jpg`).toString('base64')}`); } });
  ok('유튜브 장면 캡처', got[1].every(Boolean), got[0]);
  await page.evaluate(() => { scrollTo(0, 0); }); await wait(500); snap('recipe');
  await page.evaluate(() => backup()); await wait(5000); snap('save');
  sh('uiautomator dump /sdcard/u.xml'); const ui = sh('cat /sdcard/u.xml'), m = /text=.(?:SAVE|Save).[^>]*?bounds=.\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(ui);
  if (m) { sh(`input tap ${(+m[1] + +m[3]) / 2 | 0} ${(+m[2] + +m[4]) / 2 | 0}`); await wait(4000); }
  const f = sh('cat /sdcard/Download/recipes-*.json || true'); let j = null; try { j = JSON.parse(f); } catch {}
  ok('백업 저장', j?.app === 'recipe-book' && j.recipes.length === 1, `${f.length}자`);
  process.exit(Object.values(results).every(Boolean) ? 0 : 1);
})().catch(e => { console.log(e); snap('error'); process.exit(1); });
