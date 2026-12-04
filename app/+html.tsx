import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

// Root HTML for the web version (used by `expo export -p web`).
// Adds Telegram Mini App support: only runs when Spotjar is opened inside Telegram.
const telegramSetup = `
(function () {
  var inTelegram = /tgWebApp/.test(window.location.hash + window.location.search);
  if (!inTelegram) return;
  var s = document.createElement('script');
  s.src = 'https://telegram.org/js/telegram-web-app.js';
  s.onload = function () {
    var tg = window.Telegram && window.Telegram.WebApp;
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
      if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
      if (tg.setHeaderColor) tg.setHeaderColor('#0f172a');
      if (tg.setBackgroundColor) tg.setBackgroundColor('#0f172a');
    } catch (e) {}
  };
  document.head.appendChild(s);
})();
`;

// Some iPhones (e.g. iPhone SE-style phones on recent iOS) report a status bar height of 0 to
// home-screen web apps, so content slides under the time and battery. When SpotJar runs as an
// installed app on an iPhone and the phone reports 0, reserve the standard 20 points ourselves.
const statusBarFallback = `
(function () {
  var ios = /iPhone|iPod/.test(navigator.userAgent);
  var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (!ios || !standalone) return;
  function check() {
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;top:0;left:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top)';
    document.body.appendChild(d);
    var reported = parseFloat(getComputedStyle(d).paddingTop) || 0;
    d.remove();
    var portrait = window.innerHeight > window.innerWidth;
    document.documentElement.classList.toggle('sj-statusbar-fallback', reported === 0 && portrait);
  }
  if (document.body) check(); else document.addEventListener('DOMContentLoaded', check);
  window.addEventListener('resize', function () { setTimeout(check, 200); });
})();
`;

const statusBarCss = `
html.sj-statusbar-fallback { background-color: #0f172a; }
html.sj-statusbar-fallback #root,
html.sj-statusbar-fallback [aria-modal="true"] { padding-top: 20px; box-sizing: border-box; }
`;

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="description" content="Your jar of favourite spots, shared with friends." />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="SpotJar" />
        <meta name="theme-color" content="#0f172a" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <ScrollViewStyleReset />
        <script dangerouslySetInnerHTML={{ __html: telegramSetup }} />
        <style dangerouslySetInnerHTML={{ __html: statusBarCss }} />
        <script dangerouslySetInnerHTML={{ __html: statusBarFallback }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
