/**
 * TEMPORARY (ALF-396): a phone keyboard test page, deleted before the fix's pull request opens.
 * It copies the Inbox landing's layout with one style changed per version and records how far the
 * page moves on the first keystroke. Holds no app data. Under `/api` so it needs no sign-in.
 */
const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Keyboard test</title>
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="theme-color" content="#0a0e17">
<script>
var V=[
 ['A','As it is today',{}],
 ['B','No viewport-fit=cover',{cover:0}],
 ['C','No sideways clip on main',{clip:0}],
 ['D','No scroll padding',{sp:0}],
 ['E','Main is not a scroller',{main:0}],
 ['F','No resize per keystroke',{fit:0}],
 ['G','Before the mobile refactor',{cover:0,clip:0,old:1}]
];
var id=new URLSearchParams(location.search).get('v');
var at=V.findIndex(function(v){return v[0]===id});
var o=Object.assign({cover:1,clip:1,sp:1,main:1,fit:1,old:0},at<0?{}:V[at][2]);
document.write('<meta name="viewport" content="width=device-width, initial-scale=1'+(o.cover?', viewport-fit=cover':'')+'">');
</script>
<style>
*{box-sizing:border-box;margin:0}
html{min-height:100dvh;scrollbar-gutter:stable;color-scheme:dark;font:16px system-ui;-webkit-text-size-adjust:100%}
body{min-height:100dvh;display:flex;flex-direction:column;background:#0a0e17;color:#dde}
a{color:#4fd1e0}
.sp{scroll-padding-top:calc(3.5rem + env(safe-area-inset-top))}
.sp.old{scroll-padding-top:3.5rem}
.root{display:flex;min-height:100dvh}
.col{display:flex;flex:1;flex-direction:column;min-width:0}
header{position:sticky;top:0;z-index:20;display:flex;align-items:center;padding:env(safe-area-inset-top) 1rem 0;height:calc(3.5rem + env(safe-area-inset-top));background:#101626;border-bottom:1px solid #234}
main{display:flex;flex:1;flex-direction:column;min-width:0;padding-bottom:env(safe-area-inset-bottom)}
main.scroll{overflow-y:auto}main.clip{overflow-x:clip}
.in{display:flex;flex:1;flex-direction:column;width:100%;max-width:48rem;margin:0 auto;padding:2rem 1rem}
.grow{flex-grow:1}
form{position:relative;margin-bottom:1.5rem}
.box{position:relative;border:1px solid #4fd1e0;border-radius:1rem;background:#101626}
textarea{display:block;width:100%;resize:none;border:0;outline:0;background:transparent;color:inherit;font:16px/1.5 system-ui;padding:1rem 1rem 3.5rem;max-height:40dvh}
.old textarea{padding-bottom:3rem}
.next{display:flex;align-items:center;justify-content:center;min-height:44px}
.home{padding:calc(1rem + env(safe-area-inset-top)) 1rem 2rem}
.home a{display:block;padding:.7rem 0}
table{border-collapse:collapse;font:11px ui-monospace,monospace;width:100%}td,th{border:1px solid #345;padding:3px;text-align:right}
p{margin:.6rem 0}
</style></head><body>
<script>
var q=function(s){return document.querySelector(s)};
var KEY='kb-probe';
var saved={};try{saved=JSON.parse(localStorage.getItem(KEY))||{}}catch(e){}
if(at<0){
 var h='<div class="home"><h2>Keyboard test</h2><p>Open A. Tap the box, wait for the keyboard, type one letter, wait two seconds. Tap the keyboard\'s tick, then Next. After G, screenshot this page.</p>';
 V.forEach(function(v){h+='<a href="?v='+v[0]+'">'+v[0]+'. '+v[1]+(saved[v[0]]?' ✓':'')+'</a>'});
 h+='<table><tr><th></th><th>when</th><th>boxTop</th><th>boxBot</th><th>scrY</th><th>offT</th><th>pgT</th><th>vvH</th><th>innH</th><th>docH</th><th>main</th></tr>';
 V.forEach(function(v){(saved[v[0]]||[]).forEach(function(r){h+='<tr><td>'+v[0]+'</td><td>'+r.join('</td><td>')+'</td></tr>'})});
 h+='</table><p id="env"></p></div>';
 document.body.innerHTML=h;
 q('#env').textContent=navigator.userAgent+' | screen '+screen.width+'x'+screen.height+' | standalone '+navigator.standalone;
}else{
 var n=at+1<V.length?'?v='+V[at+1][0]:'?';
 if(o.sp)document.documentElement.classList.add('sp');
 if(o.old)document.documentElement.classList.add('old');
 document.body.innerHTML='<div class="root"><div class="col"><header>'+V[at][0]+'. '+V[at][1]+'</header><main class="'+(o.main?'scroll ':'')+(o.main&&o.clip?'clip':'')+'"><div class="in"><div class="grow"></div><form><div class="box"><textarea rows="3" enterkeyhint="send" aria-label="Test box"></textarea></div></form><a class="next" href="'+n+'">Next</a><div class="grow"></div></div></main></div></div>';
 var t=q('textarea'),rows=[],typed=false;
 var fit=function(){if(!o.fit)return;var p=t.parentElement;p.style.height=p.offsetHeight+'px';t.style.height='auto';t.style.height=t.scrollHeight+'px';p.style.height=''};
 var log=function(when){var b=t.getBoundingClientRect(),w=window.visualViewport,r=Math.round;
  rows.push([when,r(b.top),r(b.bottom),r(scrollY),r(w.offsetTop),r(w.pageTop),r(w.height),innerHeight,document.documentElement.scrollHeight,r(q('main').scrollTop)]);
  saved[V[at][0]]=rows;try{localStorage.setItem(KEY,JSON.stringify(saved))}catch(e){}};
 fit();window.addEventListener('resize',fit);t.focus();log('rest');
 t.addEventListener('beforeinput',function(){if(!typed)log('open')});
 t.addEventListener('input',function(){fit();if(typed)return;typed=true;setTimeout(function(){log('typed')},1200)});
}
</script></body></html>`;

export function GET(): Response {
  return new Response(PAGE, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    },
  });
}
