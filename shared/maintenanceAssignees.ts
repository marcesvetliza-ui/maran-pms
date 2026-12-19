/** Both common assignment sources; registering a technician grants no login. */
export function maintenanceAssignees(users:{id:string;name:string}[],staff:{id:string;name:string;isActive?:string|null}[]){
 const candidates=[...users,...staff.filter(person=>person.isActive==='true')];
 const result=new Map<string,{id:string;name:string}>();
 for(const person of candidates)if(person.id&&person.name?.trim()&&!result.has(person.id))result.set(person.id,{id:person.id,name:person.name});
 return [...result.values()];
}
