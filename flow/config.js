// Shared settings for Hello Shade flow pages. Change Dana's number here only.
export const DANA_SMS = ''; // business texting line goes here; '' = not live yet (buttons go to the contact page)
// Public contact email for policy pages. Leave '' to hide the email line.
export const CONTACT_EMAIL = '';
// Samples ($10 for up to 5 fabrics, credited to the shade order). Leave '' and the samples button texts a designer,
// which also captures the customer's number. Set it to a free order form later; the picked fabrics are
// passed as ?fabrics=Family|Color,Family|Color. Its confirmation page can be https://helloshade.co/thanks.html
export const SWATCH_KIT_URL = '';
export const SWATCH_KIT_MAX = 5;
// "Prefer we text you?" form endpoint. Leave '' to hide the phone field everywhere and keep only the text buttons.
// When set, the form POSTs JSON {phone, consent, consentText, context, page, ts} to this URL.
export const LEAD_FORM_URL = '';
// "Try on your window" auto-detect. Leave '' and customers drag the 4 corner dots themselves (photo never leaves
// the phone). Set it to the deployed server/detect-window Worker URL and the page sends a small copy of the photo
// there to find the window corners, then lets the customer nudge them. See server/detect-window/README.md.
export const DETECT_URL = '';
// "See it in your room": the same Worker's /restyle route restyles the customer's room around their window with an
// image model, then Try on opens it. Follows DETECT_URL; with no Worker, Try on opens their straightened photo as is.
export const RESTYLE_URL = DETECT_URL ? DETECT_URL.replace(/\/+$/, '') + '/restyle' : '';
// The deployed detect-window Worker (photo service + Dana by text). Only /snap/ uses it for now; Try on your window
// keeps using DETECT_URL above, so setting this doesn't change that page.
export const WORKER_URL = 'https://hs-detect-window.arieh-s-levi.workers.dev';
// "Snap" (/snap/): Dana's 3 picks for the customer's room, from the same Worker's /picks route. Follows DETECT_URL;
// with no Worker, /snap/ shows fallback picks (a light-filtering roller, a blackout roller, a woven).
export const PICKS_URL = DETECT_URL ? DETECT_URL.replace(/\/+$/, '') + '/picks' : '';
// Reply-time line (used in the studio if shown).
export const REPLY_PROMISE = '';
// The designer card next to "Text a designer". DESIGNER_PHOTO: path or URL of a real team photo.
// Leave '' to show a monogram (gold circle, first initial).
export const DESIGNER_NAME = 'Dana';
export const DESIGNER_PHOTO = 'images/people/dana-avatar.webp';
// Lifestyle photos for the page slots below. Each value: { src, alt }. Empty slots stay hidden.
// Slots: home-hero, step-1, step-2, step-3, text-designer, samples, rooms, about.
// Our own photos, saved in images/people/.
export const PEOPLE_PHOTOS = {
  'home-hero': { src: 'images/people/hero-couple.webp', alt: 'A couple relaxing on a linen sofa under a Roman shade' },
  'step-1': { src: 'images/people/coffee-window.webp', alt: 'Morning coffee in the kitchen under a woven shade' },
  'step-2': { src: 'images/people/measuring.webp', alt: 'Measuring a window with a metal tape' },
  'text-designer': { src: 'images/people/texting.webp', alt: 'A woman texting her designer from the sofa' },
  'samples': { src: 'images/people/samples.webp', alt: 'Holding fabric samples up to a window' },
  'rooms': { src: 'images/people/bedroom.webp', alt: 'A quiet bedroom with a blackout roller shade' },
  'about': { src: 'images/people/about.webp', alt: 'Looking through fabric samples at a desk' },
};
export const BRAND = { name:'Hello Shade', cream:'#FBF6F0', surface:'#FFFDFB', blush:'#F3DCD3', rose:'#A9594A', roseHover:'#8E4A3D', honey:'#E8AE45', cocoa:'#4A3530', muted:'#7A5F57' };
export const isIOS = () => /iPhone|iPad|Macintosh/i.test(navigator.userAgent) && 'ontouchend' in document || /iPhone|iPad/i.test(navigator.userAgent);
// No texting line yet: every "Text a designer" goes to the contact page.
export const smsHref = (num, body) => num ? `sms:${num}${isIOS() ? '&' : '?'}body=${encodeURIComponent(body)}` : new URL('/contact.html', location.href).href;
export const b64urlEncode = obj => btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const b64urlDecode = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g,'+').replace(/_/g,'/')))));
