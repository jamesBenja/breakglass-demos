const {chromium}=require('playwright');(async()=>{const [out,...names]=process.argv.slice(2);
const b=await chromium.launch();const p=await b.newPage({viewport:{width:1200,height:630}});
for(const n of names){await p.goto('file:///tmp/og_'+n+'.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(200);
await p.screenshot({path:out+'/'+n+'.png'});}await b.close();})();
