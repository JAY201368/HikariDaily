'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
// Independent full upstream source supplied by main; not a runtime dependency.
const upstream=require(process.env.SUNCALC_REFERENCE||require('node:path').join(__dirname,'suncalc-1.9.0-reference.cjs'));
upstream.addTime(-4,'blueEnd','blueStart');
const box={window:{}};vm.createContext(box);vm.runInContext(fs.readFileSync('prototype/solar.js','utf8'),box);const S=box.window.HIKARI_SOLAR;
const positions=Array.from({length:24},(_,h)=>{const r=upstream.getPosition(new Date(`2026-10-21T${String(h).padStart(2,'0')}:00:00+08:00`),31.23,121.47),p=S.position(h*60),az=(r.azimuth*180/Math.PI+180+360)%360,alt=r.altitude*180/Math.PI;assert(Math.abs(az-p.azimuth)<1e-8&&Math.abs(alt-p.altitude)<1e-8);return {hour:h,azimuth:az,altitude:alt,azimuthDifference:az-p.azimuth,altitudeDifference:alt-p.altitude};});
const e=upstream.getTimes(new Date('2026-10-21T12:00:00+08:00'),31.23,121.47),start=Date.parse('2026-10-21T00:00:00+08:00');
const keys={dawn:'dawn',blueEnd:'blueEnd',sunrise:'sunrise',goldEnd:'goldenHourEnd',goldStart:'goldenHour',sunset:'sunset',blueStart:'blueStart',dusk:'dusk'};
const events=Object.fromEntries(Object.entries(keys).map(([key,up])=>{const delta=(+e[up]-start)/60000-S.events[key];assert(delta>0&&delta<1.1);return [key,{upstream:e[up].toISOString(),rootMinutes:S.events[key],upstreamMinusRootSeconds:delta*60}];}));
fs.writeFileSync('prototype/review/T06A/sol-reference/upstream.json',JSON.stringify({checks:32,reference:'SunCalc v1.9.0 full upstream module, independently supplied in /tmp by main agent',positions,events},null,2));console.log('PASS 32 direct upstream comparisons (24 positions + 8 bounded event differences)');
