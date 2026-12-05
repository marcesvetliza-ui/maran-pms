import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile,writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { MonthlyCloseReport } from "../client/src/components/monthly-close-report";
const dir=process.env.MONTHLY_CLOSE_ARTIFACT_DIR||"/tmp/monthly-close-design";
const version=JSON.parse(await readFile(dir+"/version-ejemplo.json","utf8"));
const index=await readFile("dist/public/index.html","utf8");
const css=[...index.matchAll(/href="([^"]+\.css)"/g)].map(m=>'<link rel="stylesheet" href="'+m[1]+'">').join("");
const body=renderToStaticMarkup(<MonthlyCloseReport payload={version.payload}/>);
const html='<!doctype html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body class="bg-background text-foreground"><main style="max-width:1280px;margin:auto;padding:16px">'+body+'</main></body></html>';
await writeFile(dir+"/informe-ejemplo.html",html);
const server=createServer(async(req,res)=>{try{
 if(req.url==="/"){res.setHeader("content-type","text/html");res.end(html);return;}
 const path=(req.url||"").split("?")[0];
 if(!/^\/assets\/[a-zA-Z0-9._-]+\.css$/.test(path)){res.statusCode=404;res.end();return;}
 res.setHeader("content-type","text/css");res.end(await readFile(resolve("dist/public","."+path)));
}catch{res.statusCode=500;res.end();}});
await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
const browser=await chromium.launch({headless:true});
const results=[];
try{
 for(const width of [320,390,768,1440])for(const dark of [false,true]){
  const page=await browser.newPage({viewport:{width,height:950}});
  await page.goto("http://127.0.0.1:"+(server.address() as any).port,{waitUntil:"networkidle"});
  if(dark)await page.evaluate(()=>document.documentElement.classList.add("dark"));
  const layout=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  if(layout.scroll>layout.width)throw Error("Horizontal overflow "+JSON.stringify({width,dark,...layout}));
  await page.screenshot({path:dir+"/informe-"+width+(dark?"-oscuro":"")+".png",fullPage:true});
  if(!dark && [390,1440].includes(width)){
   const bytes=await page.screenshot({fullPage:false});
   console.log("MONTHLY_SCREENSHOT_"+width+"="+bytes.toString("base64"));
  }
  results.push({width,dark,...layout});await page.close();
 }
 await writeFile(dir+"/validacion-diseno.json",JSON.stringify(results,null,2));
}finally{await browser.close();await new Promise<void>(r=>server.close(()=>r()));}
