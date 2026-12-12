// Reuse the character already served publicly by this site's existing home, not a new upload.
// The staging design shows it twice (round brand avatar + arched hero figure);
// both point at the same blob URL derived from the home page's public avatar.
async function showExistingPortrait() {
  const portrait = document.getElementById('existing-portrait');
  const avatar = document.getElementById('brand-avatar');
  if (!portrait && !avatar) return;
  try {
    const response = await fetch('./index.html',{credentials:'omit'});
    if (!response.ok) return;
    const home = await response.text();
    const match = /<img class="avatar" src="data:image\/(png|webp);base64,([A-Za-z0-9+/=]{20,4000000})" alt="LORIANO 프로필 원본 사진"/.exec(home);
    if (!match) return;
    const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes],{type:`image/${match[1]}`}));
    let pending = 0;
    const done = () => { if (--pending <= 0) URL.revokeObjectURL(url); };
    for (const img of [portrait, avatar]) {
      if (!img) continue;
      pending++;
      img.onload = () => {
        img.hidden = false;
        if (img === portrait) img.parentElement?.classList.add('has-image');
        done();
      };
      img.onerror = done;
      img.src = url;
    }
    if (!pending) URL.revokeObjectURL(url);
  } catch { /* The decorative pastel frames remain usable without a portrait. */ }
}
if (typeof window.requestIdleCallback === 'function') requestIdleCallback(showExistingPortrait,{timeout:2000});
else window.setTimeout(showExistingPortrait,500);
