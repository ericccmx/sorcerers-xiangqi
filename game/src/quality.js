// One switch for phones/tablets: smaller textures, models and render targets.
// Override with ?q=low or ?q=high in the URL.
const q = new URLSearchParams(location.search).get('q');
const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;
const mobileUA = /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const LOW = q === 'low' || (q !== 'high' && (touchOnly || mobileUA));
export const MODEL_DIR = LOW ? '/models/m/' : '/models/';
export const TOUCH = matchMedia('(pointer: coarse)').matches;
