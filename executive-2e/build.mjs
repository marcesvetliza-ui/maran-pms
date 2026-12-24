import fs from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import * as icons from 'lucide-react'
const read=p=>fs.readFileSync(p,'utf8')
const symbols=Object.fromEntries('Building2 ChartNoAxesCombined ChartSpline BellDot BookOpen CalendarDays Camera ChevronDown ArrowRight ArrowUpRight ArrowDownRight BedDouble Wallet Cards CircleDollarSign BadgeDollarSign TrendingUp TrendingDown CalendarX2 TriangleAlert ArrowLeftRight X ChevronRight ChevronLeft Info Check Users Search CircleHelp Layers3 ChartColumn Clock3 ListFilter Percent Hotel CalendarRange CircleCheckBig MoveRight ClipboardList Banknote ChartPie'.split(' ').filter(k=>icons[k]).map(k=>[k,renderToStaticMarkup(createElement(icons[k],{size:18,strokeWidth:1.8,'aria-hidden':true}))]))
fs.writeFileSync('Executive.html',`<!doctype html><html lang="es-AR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"><title>Xenia Executive · Hotel del Faro</title><style>${read('style.css')}</style><body><div id="app"></div><dialog id="modal"></dialog><script>const data=${read('datos.json')},icons=${JSON.stringify(symbols)};\n${read('app.js')}</script></body></html>`)
