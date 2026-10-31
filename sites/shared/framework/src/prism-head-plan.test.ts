import { afterEach, expect, test } from 'bun:test';
import { injectMetadata as candidate, runRoute as candidateRoute } from './prism-runtime';
const host=globalThis as any;
const previousToken=host.__bextPrismTokenScan,previousPlan=host.__bextPrismHeadPlan;
afterEach(()=>{host.__bextPrismTokenScan=previousToken;host.__bextPrismHeadPlan=previousPlan;});
function original(html:string,metadata:string,auto=''):string{
 const previous=host.__bextPrismHeadPlan;host.__bextPrismHeadPlan=false;
 try{return candidate(html,metadata,auto);}finally{host.__bextPrismHeadPlan=previous;}
}
async function originalRoute(args:any){
 const previous=host.__bextPrismHeadPlan;host.__bextPrismHeadPlan=false;
 try{return await candidateRoute(args);}finally{host.__bextPrismHeadPlan=previous;}
}
test('original-offset edits preserve CSS placement, Unicode, raw text and metadata ownership',()=>{
 host.__bextPrismTokenScan=true;host.__bextPrismHeadPlan=true;
 const fragments=['<title>new</title>','<link rel="canonical" href="/new">','<link rel="alternate" hreflang="fr" href="/fr">','<meta name="robots" content="index,follow">','<meta property="og:image" content="/same">'];
 const tags=['<title>old</title>','<link rel="stylesheet canonical" href="/old">','<link rel="alternate stylesheet" hreflang="fr" href="/old-fr">','<style>.x{color:red}/*İ😊*/</style>','<meta property="og:image" content="/same"><meta property="og:image:width" content="1200">','<meta name="robots" content="noindex">','<!--<style>not CSS</style>-->','<script>const x="<style>not CSS</style>";</script>','<noscript><link rel="stylesheet" href="/hidden"></noscript>','<link rel="stylesheet" href="/kept">','<title>second</title>'];
 let state=77127;
 function random(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state;}
 for(let n=0;n<12000;n++){
  const head=tags.filter(()=>random()%3!==0).sort(()=>random()%3-1).join('');
  const html='<!DOCTYPE html><HTML><HEAD data-x="İ">'+head+'</HEAD><BODY>body-İ😊-'+n+'<script>"</head>"</script></BODY></HTML>';
  const fragment=fragments[n%fragments.length]+(n%4===0?fragments[(n+1)%fragments.length]:'');
  const auto=n%7===0?'<link rel="icon" href="/favicon">':'';
  expect(candidate(html,fragment,auto)).toBe(original(html,fragment,auto));
 }
});

import { safe } from './jsx';
test('combined runtime and metadata retain exact buffered and streamed ordering',async()=>{
 host.__bextPrismTokenScan=true;host.__bextPrismHeadPlan=true;
 const heads=['<title>old</title>','<style>.x{color:red}</style>','<title>old</title><style>.x{content:"İ😊"}</style>','<link rel="canonical stylesheet" href="/old"><title>old</title>','<script>const a="</head><style>";</script><style>.x{color:red}</style>','<!--<style>ignored</style>--><title>old</title>','<link rel="stylesheet" href="/kept"><title>old</title>','<title>old</title><link rel="stylesheet canonical" href="/old"><style>.x{color:blue}</style>'];
 for(let n=0;n<128;n++){
  const content='<main>İ😊-'+n+'</main>';
  const html=n%7===0?'<BODY>'+content+'</BODY>':n%11===0?'<script>"<head>"</script>'+content:n%13===0?'<title>no opener</title></head><body>'+content+'</body>':'<!doctype html><HTML><HEAD>'+heads[n%heads.length]+'</HEAD><BODY>'+content+'</BODY></HTML>';
  const metadata=n%3===0?{title:'new',alternates:{canonical:'/new'}}:n%3===1?{title:'new'}:{description:'new'};
  const args={Page:()=>safe(content),layouts:[()=>safe(html)],staticMetadata:metadata,envelope:{request:{method:'GET',url:'https://fixture.invalid/p',headers:{},body:null},params:{},searchParams:{}}};
  const before:any=await originalRoute(args),after:any=await candidateRoute(args);
  expect(after).toEqual(before);
  const split=[html.slice(0,10),html.slice(10,37),html.slice(37)];
  const layout=()=> (async function*(){for(const chunk of split)yield chunk;})();
  const oldChunks:string[]=[],newChunks:string[]=[];
  await originalRoute({...args,layouts:[layout],chunkSink:(s:string)=>oldChunks.push(s)} as any);
  await candidateRoute({...args,layouts:[layout],chunkSink:(s:string)=>newChunks.push(s)} as any);
  expect(newChunks.join('')).toBe(oldChunks.join(''));
 }
});

test('head-plan selection stays out of the request environment and purity tracker',()=>{
 const previousProcess=host.process,previousImpure=host.__bextImpure;
 try{
  host.process={env:new Proxy({},{get(){throw Error('unexpected request environment read');}})};
  for(const token of [false,true])for(const enabled of [false,true]){
   host.__bextPrismTokenScan=token;host.__bextPrismHeadPlan=enabled;host.__bextImpure=false;
   expect(candidate('<html><head><title>old</title><style>.x{color:red}</style></head><body>keep</body></html>','<title>new</title>'))
    .toBe('<html><head><title>new</title><style>.x{color:red}</style></head><body>keep</body></html>');
   expect(host.__bextImpure).toBe(false);
  }
 }finally{host.process=previousProcess;host.__bextImpure=previousImpure;}
});
