/**
 * Pictures going along with the next sentence from the phone: chosen or taken with ＋, or pasted, shown small over
 * the line with a × each until they are sent (then they stand with their sentence, public/phonethread.js). A big one is drawn again at 2048 px as a JPEG first (a phone's photo is
 * several MB, and a HEIC is no kind the server takes). They stay until a send succeeds, each with the conversation it
 * was added in: a private screenshot never goes along into another one opened meanwhile.
 */
(function (root) {
  const Face = root.FlaudePhoneFace;
  const JPEG = 'image/jpeg';
  const QUALITY = 0.85;
  // What the desk keeps of one file (app.js, /api/upload).
  const FILE_MAX = 25 * 1024 * 1024;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const base64Of = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('讀不到這個檔案'));
    reader.readAsDataURL(blob);
  });

  const load = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('這張圖打不開'));
    img.src = url;
  });

  /**
   * @param {Document} doc
   * @param {{card:object, onNotice:(text:string)=>void, line:HTMLTextAreaElement}} deps
   */
  function create(doc, { card, onNotice, line }) {
    const strip = doc.getElementById('pics');
    const input = doc.getElementById('pic-input');
    const fileInput = doc.getElementById('file-input');
    let pics = [];
    let lastN = 0;
    // The conversation on the screen: only its own pictures are shown and sent.
    let conv = '';
    const mine = () => pics.filter((pic) => pic.conv === conv);

    /** The picture as it is sent: as it came when small, else drawn again, on white (a JPEG has nothing see-through). */
    async function ready(file, url) {
      const img = await load(url);
      const fit = Face.fitPic(img.naturalWidth, img.naturalHeight);
      if (Face.keepsPic(file, fit)) return { type: file.type, data: await base64Of(file) };
      const canvas = doc.createElement('canvas');
      canvas.width = fit.width;
      canvas.height = fit.height;
      const pen = canvas.getContext('2d');
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, fit.width, fit.height);
      pen.drawImage(img, 0, 0, fit.width, fit.height);
      const blob = await new Promise((resolve) => { canvas.toBlob(resolve, JPEG, QUALITY); });
      if (!blob) throw new Error('這張圖處理不了');
      return { type: JPEG, data: await base64Of(blob) };
    }

    function draw() {
      const here = mine();
      strip.hidden = here.length === 0;
      strip.innerHTML = here.map((pic, i) => `<span class="shot${pic.name ? ' file' : ''}${pic.data ? '' : ' reading'}">${pic.name ? `<b>${escapeText(pic.name)}</b>` : `<img src="${pic.url}" alt="圖${i + 1}">`}`
        + `<button type="button" data-drop="${pic.n}" aria-label="拿掉${pic.name ? escapeText(pic.name) : `圖${i + 1}`}"></button></span>`).join('');
    }

    function drop(gone) {
      pics.filter((pic) => gone.includes(pic.n)).forEach((pic) => URL.revokeObjectURL(pic.url));
      pics = pics.filter((pic) => !gone.includes(pic.n));
      draw();
    }

    /** @param {File[]} files  @param {boolean} [asFiles] kept on the desk under their names, for Claude to read there; a picture among them is still a picture */
    async function add(files, asFiles = false) {
      const room = Face.MAX_PICS - mine().length;
      if (files.length > room) onNotice(`一句最多 ${Face.MAX_PICS} 個，多的沒有加`);
      const fresh = files.slice(0, room).map((file) => { lastN += 1; const name = asFiles && !file.type.startsWith('image/') ? file.name || '檔案' : ''; return { n: lastN, file, name, url: name ? '' : URL.createObjectURL(file) }; });
      pics = pics.concat(fresh.map(({ n, url, name }) => ({ n, conv, url, name, type: '', data: '' })));
      draw();
      const there = (n) => pics.some((pic) => pic.n === n);
      // One after another: eight photos decoded at once is more memory than a phone's page may have.
      for (const { n, file, url, name } of fresh) {
        if (!there(n)) continue;
        try {
          if (name && file.size > FILE_MAX) throw new Error(`${name} 太大（最多 25 MB）`);
          if (name && !file.size) throw new Error(`${name} 是空的`);
          const made = name ? { type: file.type, data: await base64Of(file) } : await ready(file, url);
          pics = pics.map((pic) => (pic.n === n ? { ...pic, ...made } : pic));
          draw();
        } catch (err) {
          // Taken off with its × meanwhile: nothing to say.
          if (there(n)) onNotice(err.message);
          drop([n]);
        }
      }
    }

    /** The picture on the clipboard, asked for outright: a phone's own paste menu often offers none to a line of text. */
    async function paste() {
      try {
        const found = [];
        for (const entry of await root.navigator.clipboard.read()) {
          const type = entry.types.find((one) => one.startsWith('image/'));
          if (type) found.push(await entry.getType(type));
        }
        if (found.length) await add(found); else onNotice('剪貼簿裡沒有圖');
      } catch { onNotice('拿不到剪貼簿（沒有允許，或裡面沒有東西）'); }
    }

    function choose() {
      const canPaste = Boolean(root.navigator.clipboard && root.navigator.clipboard.read);
      card.open({ title: '加圖片或檔案', actions: [{ label: '選圖片或拍照', run: () => input.click() }, { label: '選檔案', run: () => fileInput.click() }].concat(canPaste ? { label: '貼上剪貼簿的圖', run: paste } : []) });
    }

    doc.getElementById('add-pic').addEventListener('click', choose);
    input.addEventListener('change', () => { const files = Array.from(input.files || []); input.value = ''; add(files); });
    fileInput.addEventListener('change', () => { const files = Array.from(fileInput.files || []); fileInput.value = ''; add(files, true); });
    strip.addEventListener('click', (event) => { const button = event.target.closest('[data-drop]'); if (button) drop([Number(button.dataset.drop)]); });
    line.addEventListener('paste', (event) => {
      const files = Array.from(event.clipboardData ? event.clipboardData.items : [])
        .filter((entry) => entry.kind === 'file' && entry.type.startsWith('image/')).map((entry) => entry.getAsFile()).filter(Boolean);
      if (!files.length) return;
      event.preventDefault();
      add(files);
    });

    /** The pictures of the sentence being sent: off the strip, still to be shown with it until it is through. */
    function take() {
      const going = mine();
      pics = pics.filter((pic) => !going.includes(pic));
      draw();
      return going;
    }
    const release = (gone) => gone.forEach((pic) => URL.revokeObjectURL(pic.url));
    const putBack = (back) => { pics = pics.concat(back); draw(); };

    return { show: (id) => { conv = id; draw(); }, count: () => mine().length, reading: () => mine().some((pic) => !pic.data), take, release, putBack };
  }

  root.FlaudePhonePics = { create };
})(self);
