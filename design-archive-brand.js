// Reuse the character already served publicly by this site's existing home, not a new upload.
async function showExistingPortrait() {
  const portrait = document.getElementById('existing-portrait');
  if (!portrait) return;
  try {
    const response = await fetch('./index.html',{credentials:'omit'});
    if (!response.ok) return;
    const home = await response.text();
    const match = /<img class="avatar" src="data:image\/(png|webp);base64,([A-Za-z0-9+/=]{20,4000000})" alt="LORIANO 프로필 원본 사진"/.exec(home);
    if (!match) return;
    const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes],{type:`image/${match[1]}`}));
    portrait.onload = () => { portrait.hidden = false; URL.revokeObjectURL(url); };
    portrait.onerror = () => URL.revokeObjectURL(url);
    portrait.src = url;
  } catch { /* The decorative matrix remains usable without a portrait. */ }
}
if (typeof window.requestIdleCallback === 'function') requestIdleCallback(showExistingPortrait,{timeout:2000});
else window.setTimeout(showExistingPortrait,500);
