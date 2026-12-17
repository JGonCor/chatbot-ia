// Iconos de Tabler (https://tabler.io/icons, licencia MIT).
// Se incluyen en el bundle solo los que se importan aquí: el plugin "tabler:" de
// scripts/build-web.mjs lee el SVG del paquete @tabler/icons y exporta su contenido.
import alertCircle from 'tabler:alert-circle';
import alertTriangle from 'tabler:alert-triangle';
import archive from 'tabler:archive';
import arrowRight from 'tabler:arrow-right';
import arrowsExchange from 'tabler:arrows-exchange';
import bolt from 'tabler:bolt';
import books from 'tabler:books';
import brandWhatsapp from 'tabler:brand-whatsapp';
import brandWordpress from 'tabler:brand-wordpress';
import buildingStore from 'tabler:building-store';
import chartBar from 'tabler:chart-bar';
import check from 'tabler:check';
import chevronLeft from 'tabler:chevron-left';
import chevronRight from 'tabler:chevron-right';
import circleCheck from 'tabler:circle-check';
import circleDashed from 'tabler:circle-dashed';
import circleX from 'tabler:circle-x';
import clock from 'tabler:clock';
import code from 'tabler:code';
import copy from 'tabler:copy';
import database from 'tabler:database';
import deviceDesktop from 'tabler:device-desktop';
import deviceMobile from 'tabler:device-mobile';
import download from 'tabler:download';
import externalLink from 'tabler:external-link';
import eye from 'tabler:eye';
import fileSpreadsheet from 'tabler:file-spreadsheet';
import fileText from 'tabler:file-text';
import flask from 'tabler:flask';
import inbox from 'tabler:inbox';
import infoCircle from 'tabler:info-circle';
import key from 'tabler:key';
import layoutDashboard from 'tabler:layout-dashboard';
import link from 'tabler:link';
import listDetails from 'tabler:list-details';
import loader2 from 'tabler:loader-2';
import lock from 'tabler:lock';
import logout from 'tabler:logout';
import mapPin from 'tabler:map-pin';
import menu2 from 'tabler:menu-2';
import messageChatbot from 'tabler:message-chatbot';
import messageCircle from 'tabler:message-circle';
import messages from 'tabler:messages';
import microphone from 'tabler:microphone';
import moon from 'tabler:moon';
import packageIcon from 'tabler:package';
import paperclip from 'tabler:paperclip';
import pencil from 'tabler:pencil';
import photo from 'tabler:photo';
import photoUp from 'tabler:photo-up';
import playerPause from 'tabler:player-pause';
import playerPlay from 'tabler:player-play';
import plugConnected from 'tabler:plug-connected';
import plus from 'tabler:plus';
import qrcode from 'tabler:qrcode';
import refresh from 'tabler:refresh';
import restore from 'tabler:restore';
import robot from 'tabler:robot';
import search from 'tabler:search';
import send from 'tabler:send';
import shieldCheck from 'tabler:shield-check';
import shieldLock from 'tabler:shield-lock';
import sparkles from 'tabler:sparkles';
import sun from 'tabler:sun';
import trash from 'tabler:trash';
import unlink from 'tabler:unlink';
import upload from 'tabler:upload';
import user from 'tabler:user';
import userStar from 'tabler:user-star';
import users from 'tabler:users';
import world from 'tabler:world';
import x from 'tabler:x';

export const ICONS = {
  'alert-circle': alertCircle,
  'alert-triangle': alertTriangle,
  archive,
  'arrow-right': arrowRight,
  'arrows-exchange': arrowsExchange,
  bolt,
  books,
  'brand-whatsapp': brandWhatsapp,
  'brand-wordpress': brandWordpress,
  'building-store': buildingStore,
  'chart-bar': chartBar,
  check,
  'chevron-left': chevronLeft,
  'chevron-right': chevronRight,
  'circle-check': circleCheck,
  'circle-dashed': circleDashed,
  'circle-x': circleX,
  clock,
  code,
  copy,
  database,
  'device-desktop': deviceDesktop,
  'device-mobile': deviceMobile,
  download,
  'external-link': externalLink,
  eye,
  'file-spreadsheet': fileSpreadsheet,
  'file-text': fileText,
  flask,
  inbox,
  'info-circle': infoCircle,
  key,
  'layout-dashboard': layoutDashboard,
  link,
  'list-details': listDetails,
  'loader-2': loader2,
  lock,
  logout,
  'map-pin': mapPin,
  'menu-2': menu2,
  'message-chatbot': messageChatbot,
  'message-circle': messageCircle,
  messages,
  microphone,
  moon,
  package: packageIcon,
  paperclip,
  pencil,
  photo,
  'photo-up': photoUp,
  'player-pause': playerPause,
  'player-play': playerPlay,
  'plug-connected': plugConnected,
  plus,
  qrcode,
  refresh,
  restore,
  robot,
  search,
  send,
  'shield-check': shieldCheck,
  'shield-lock': shieldLock,
  sparkles,
  sun,
  trash,
  unlink,
  upload,
  user,
  'user-star': userStar,
  users,
  world,
  x,
} as const;

export type IconName = keyof typeof ICONS;

/** Marcado SVG estático del ícono (no contiene datos del usuario). */
export function iconSvg(name: IconName, size = 18, strokeWidth = 1.75): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

/** Crea el elemento SVG del ícono. */
export function icon(name: IconName, size = 18, strokeWidth = 1.75): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, size, strokeWidth); // contenido estático del paquete de íconos
  return t.content.firstElementChild as SVGSVGElement;
}
