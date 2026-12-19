/** Common PMS modules, selected independently for each validation property. */
export const OPERATIONAL_MODULES = ['housekeeping','maintenance'] as const;
export type OperationalModule = typeof OPERATIONAL_MODULES[number];
export const OPERATIONAL_RESOURCES:Record<OperationalModule,string[]> = {
 housekeeping:['sidebar:/housekeeping','api:housekeeping:supervisor-view'],
 maintenance:['sidebar:/maintenance','api:maintenance:requests-create','api:maintenance:equipment-manage'],
};
type Rule=readonly [string,RegExp];
const housekeeping:Rule[]=[
 ['GET|HEAD',/^\/api\/housekeeping(?:\/(?:inventory|preparations|planning|availability|staff(?:\/expired)?))?$/],
 ['GET|HEAD',/^\/api\/housekeeping\/(?!daily-report$)[^/]+$/],
 ['POST',/^\/api\/housekeeping(?:\/(?:bulk|assign|staff))?$/],
 ['PATCH|DELETE',/^\/api\/housekeeping\/[^/]+$/],
 ['POST',/^\/api\/housekeeping\/[^/]+\/(?:start|complete|inspect|finish-turn)$/],
 ['PATCH',/^\/api\/housekeeping\/room\/[^/]+\/status$/],
 ['PUT',/^\/api\/housekeeping\/room\/[^/]+\/preparation$/],
 ['PUT',/^\/api\/housekeeping\/availability\/[^/]+\/[^/]+$/],
 ['POST',/^\/api\/housekeeping\/planning\/[^/]+\/bed-preparation$/],
 ['GET|HEAD',/^\/api\/lost-found(?:\/[^/]+|\/lookup-room\/[^/]+)?$/],
 ['POST',/^\/api\/lost-found$/],['PATCH',/^\/api\/lost-found\/[^/]+(?:\/status)?$/],
 ['GET|HEAD|POST',/^\/api\/(?:safe-box-openings|loan-items|item-loans)$/],
 ['PATCH|DELETE',/^\/api\/loan-items\/[^/]+$/],['PATCH',/^\/api\/item-loans\/[^/]+\/return$/],
];
const maintenance:Rule[]=[
 ['GET|HEAD',/^\/api\/maintenance\/(?:request-rooms|dashboard|system-users|staff(?:\/[^/]+)?|work-orders(?:\/[^/]+(?:\/equipment)?)?|equipment(?:\/[^/]+)?|preventive(?:\/[^/]+\/rooms(?:\/[^/]+\/history)?)?)$/],
 ['POST',/^\/api\/maintenance\/(?:staff|work-orders|equipment|equipment\/[^/]+\/work-orders|preventive(?:\/rooms|\/[^/]+\/done|\/[^/]+\/rooms\/[^/]+\/done)?)$/],
 ['PATCH|DELETE',/^\/api\/maintenance\/(?:staff|work-orders|preventive)\/[^/]+$/],
 ['PATCH|DELETE',/^\/api\/maintenance\/preventive\/[^/]+\/rooms$/],
 ['PUT',/^\/api\/maintenance\/(?:equipment\/[^/]+|work-orders\/[^/]+\/equipment)$/],
];
const matches=(rules:Rule[],method:string,path:string)=>rules.some(([methods,re])=>methods.split('|').includes(method)&&re.test(path));
export function operationalModuleRequest(method:string,path:string):OperationalModule|undefined{
 if(path==='/api/housekeeping/daily-report')return undefined;
 if(matches(housekeeping,method,path))return 'housekeeping';
 if(matches(maintenance,method,path))return 'maintenance';
}
/** These existing shared blocks remain readable by the accommodation planning. */
export function operationalBlockWrite(method:string,path:string){
 return method==='POST'&&path==='/api/maintenance/blocks'||['PATCH','DELETE'].includes(method)&&/^\/api\/maintenance\/blocks\/[^/]+$/.test(path);
}
