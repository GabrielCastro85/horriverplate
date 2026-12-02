(() => {
  const preview = document.querySelector("#awards-card img");
  const status = document.getElementById("awards-preview-status");
  const download = document.getElementById("awards-image-download");

  async function renderInBrowser() {
    const frame = document.createElement("iframe");
    frame.title = "Renderização do card de votação";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:720px;height:1280px;border:0";
    try {
      await new Promise((resolve) => {
        frame.addEventListener("load", resolve, { once: true });
        frame.src = preview.dataset.fallbackSrc;
        document.body.append(frame);
      });
      const card = frame.contentDocument.querySelector(".vrc-card");
      if (!card) throw new Error("Card de votação indisponível");
      await new Promise((resolve, reject) => {
        const script = frame.contentDocument.createElement("script");
        script.src = "/share/assets/html-to-image.js";
        script.onload = resolve;
        script.onerror = reject;
        frame.contentDocument.head.append(script);
      });
      return await frame.contentWindow.htmlToImage.toJpeg(card, {
        quality: 0.94,
        pixelRatio: 1,
      });
    } finally {
      frame.remove();
    }
  }

  let imageReady;
  function loadImage() {
    if (imageReady) return imageReady;
    status.textContent = "Carregando a prévia…";
    imageReady = new Promise((resolve, reject) => {
      preview.onload = () => resolve(null);
      preview.onerror = reject;
      preview.src = preview.dataset.src;
    }).catch(async () => {
      preview.onload = null;
      preview.onerror = null;
      status.textContent = "Gerando a imagem no navegador…";
      const jpeg = await renderInBrowser();
      preview.src = jpeg;
      await preview.decode();
      return jpeg;
    }).then((jpeg) => {
      status.textContent = "";
      return { jpeg };
    }).catch(() => {
      preview.removeAttribute("src");
      status.textContent = "Não foi possível gerar a prévia. Clique em baixar para tentar novamente.";
      imageReady = null;
      return null;
    });
    return imageReady;
  }

  loadImage();
  download?.addEventListener("click", async (event) => {
    event.preventDefault();
    const image = await loadImage();
    if (!image) return;
    if (!image.jpeg) {
      window.location.assign(download.href);
      return;
    }
    const link = document.createElement("a");
    link.href = image.jpeg;
    link.download = preview.dataset.filename;
    link.click();
  });
})();
