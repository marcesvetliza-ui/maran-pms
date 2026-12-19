import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {expect,type Page} from '@playwright/test';

/** The shared report against the compiled PMS and its current synthetic stays. */
export async function exerciseDailyReport(admin:Page,reception:Page,origin:string,captureDir?:string,operationalModules=false){
 const request=admin.context().request;
 const stays=await (await request.get(origin+'/api/reservations')).json();
 const departed=stays.find((r:any)=>r.status==='checked_out');assert.ok(departed);
 const day=departed.checkOutDate;assert.match(day,/^\d{4}-\d{2}-\d{2}$/);
 const path='/api/housekeeping/daily-report?date='+day;
 const response=await request.get(origin+path);assert.equal(response.status(),200);const report=await response.json();
 assert.equal(report.date,day);assert.ok(report.checkIns.length+report.checkOuts.length>0);
 for(const row of [...report.checkIns,...report.checkOuts])for(const field of ['phone','documentNumber','totalRoomAmount','folioBalance','finalRatePerNight','notes'])assert.equal(field in row,false,field);
 await admin.goto(origin+'/housekeeping-daily-report');await expect(admin.getByRole('heading',{name:'Planilla diaria Housekeeping',exact:true})).toBeVisible();
 await admin.locator('#hsk-report-date').fill(day);
 await expect(admin.locator('#hsk-report-date')).toHaveValue(day);await expect(admin.getByRole('button',{name:'Imprimir',exact:true})).toBeEnabled();
 await expect(admin.getByRole('link',{name:'Planilla diaria Housekeeping',exact:true})).toBeVisible();
 const first=[...report.checkIns,...report.checkOuts][0];await expect(admin.locator('.hsk-report')).toContainText(first.roomNumber);await expect(admin.locator('.hsk-report')).toContainText(first.guestName);
 assert.equal((await reception.context().request.get(origin+path)).status(),200);
 assert.equal((await request.get(origin+'/api/housekeeping/daily-report?date=2026-02-30')).status(),400);
 for(const method of ['post','put','patch','delete'] as const)assert.equal((await request[method](origin+'/api/housekeeping/daily-report',{headers:{Origin:origin},data:{}})).status(),403);
 for(const other of ['/api/housekeeping','/api/housekeeping/staff','/api/maintenance/work-orders'])assert.equal((await request.get(origin+other)).status(),operationalModules?200:403);
 const print=await admin.evaluate(async()=>{let printed=false;window.print=()=>{printed=true;};const button=Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Imprimir');button?.click();return printed;});assert.equal(print,true);
 if(captureDir){mkdirSync(captureDir,{recursive:true});await admin.screenshot({path:captureDir+'/housekeeping-daily-report.png',fullPage:true});writeFileSync(captureDir+'/housekeeping-daily-report.json',JSON.stringify({date:day,arrivals:report.checkIns.length,departures:report.checkOuts.length,privacyProjection:true,adminAndReception:true,otherModulesBlocked:!operationalModules,operationalModulesEnabled:operationalModules,readOnly:true},null,2));}
 console.log('daily-report: common native UI, actual stays, limited projection, reception access and independent module capabilities');
 return {readOnly:true,adminAndReception:true,privacyProjection:true,printing:true};
}
