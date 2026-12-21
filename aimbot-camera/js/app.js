// Start de app en wisselt tussen camera, editor en galerij.
import { initCamera, setActive } from './camera.js';
import { initEditor, openEditor } from './editor.js';
import { initGallery, openGallery, lastThumb } from './gallery.js';
import { initAI } from './ai.js';
import { initOnline } from './online.js';
import { $, use, inClaude, toast } from './ui.js';

const screens = ['cam', 'edit', 'gal'];
function go(name) { for (const s of screens) $(s).hidden = s !== name; setActive(name === 'cam'); }
async function thumb() { const t = await lastThumb(); $('bRoll').style.backgroundImage = t ? `url("${t}")` : ''; }
const camera = () => { go('cam'); thumb(); };
const gallery = async (id) => { go('gal'); await openGallery(id); thumb(); };

const newShot = (shot) => { go('edit'); openEditor(shot, (r) => (r.saved ? gallery(r.saved) : camera())); };
const editSaved = (shot) => { go('edit'); openEditor(shot, (r) => gallery(r.saved)); };

initEditor(); initGallery({ back: camera, edit: editSaved }); $('bRoll').onclick = () => gallery();
if (inClaude()) { initAI(); use('downloads'); }
initCamera(newShot).catch((e) => { console.error(e); toast('Something went wrong while starting. Reload the page.'); });
thumb(); initOnline();
document.documentElement.dataset.ready = '1';
