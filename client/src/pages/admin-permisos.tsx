import { CUSTOM_ROLE_ADMIN_ONLY, isCustomRole } from "@shared/user-roles";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ChevronDown, LockKeyhole, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

type PermissionsCatalogResponse = {
  roles: string[];
  roleLabels?: Record<string, string>;
  catalog: Array<{ resourceKey: string; label: string; section: string }>;
  grants: Array<{ role: string; resourceKey: string }>;
};

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  manager: "Gerente",
  ama_de_llaves: "Ama de Llaves",
  reception: "Recepción",
  housekeeping: "Housekeeping",
  maintenance: "Mantenimiento",
  restaurant: "Restaurant",
  spa: "Spa",
  events: "Eventos",
  resp_deposito: "Resp. Depósito",
  resp_administracion: "Resp. Administración",
  responsable_area: "Responsable de Área",
  jefe_recepcion: "Jefe de Recepción",
  comercial: "Comercial",
};

const QUERY_KEY = ["/api/admin/role-permissions"];

import { organizePermissions, normalizePermissionSearch, permissionGroup, PERMISSION_GROUPS } from "@/lib/permission-presentation";

const OPEN_AREAS_KEY = "maran:permission-areas:v1";
function initialOpenAreas(): string[] {
  try { const value = JSON.parse(localStorage.getItem(OPEN_AREAS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch { return []; }
}
export default function AdminPermisosPage() {
  const { toast } = useToast();
  const [filter, setFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [accessFilter, setAccessFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [roleFilter, setRoleFilter] = useState<string | null>(null);
  const [openAreas, setOpenAreas] = useState<string[]>(initialOpenAreas);
  const [searchCollapsed, setSearchCollapsed] = useState<{signature:string; areas:string[]}>({signature:"", areas:[]});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const { data, isLoading, error } = useQuery<PermissionsCatalogResponse>({ queryKey: QUERY_KEY });
  const sections = useMemo(() => organizePermissions(data?.catalog ?? []), [data?.catalog]);
  const grantSet = useMemo(() => new Set((data?.grants ?? []).map(g => `${g.role}:${g.resourceKey}`)), [data?.grants]);
  const selectedRole = roleFilter ?? (data?.roles.includes("reception") ? "reception" : data?.roles.find(r => r !== "admin") ?? data?.roles[0] ?? "");
  const roles = (data?.roles ?? []).filter(role => !selectedRole || role === selectedRole);
  const label = (role: string) => data?.roleLabels?.[role] ?? ROLE_LABELS[role] ?? role;
  const granted = (role: string, key: string) => (role === "admin" && key.startsWith("api:ota:")) || grantSet.has(`${role}:${key}`);
  useEffect(() => { try { localStorage.setItem(OPEN_AREAS_KEY, JSON.stringify(openAreas)); } catch { /* Storage may be unavailable. */ } }, [openAreas]);
  const query = normalizePermissionSearch(filter.trim());
  const searching = !!query || (!!selectedRole && accessFilter !== "all");
  const searchSignature = JSON.stringify([query, accessFilter, selectedRole, areaFilter]);
  const filteredSections = sections.filter(area => !areaFilter || area.name === areaFilter).map(area => ({...area,
    items: area.items.filter(item => (!query || normalizePermissionSearch(`${area.name} ${item.section} ${item.label} ${permissionGroup(item)}`).includes(query))
      && (!selectedRole || accessFilter === "all" || granted(selectedRole, item.resourceKey) === (accessFilter === "enabled")))
  })).filter(area => area.items.length);
  const toggleMutation = useMutation({
    mutationFn: ({role, resourceKey, grant}: {role:string; resourceKey:string; grant:boolean}) =>
      apiRequest("POST", `/api/admin/role-permissions/${grant ? "grant" : "revoke"}`, {role, resourceKey}),
    onMutate: ({role, resourceKey}) => setFeedback(prev => ({...prev, [`${role}:${resourceKey}`]: "Guardando…"})),
    onSuccess: async (_, {role, resourceKey}) => {
      await Promise.all([
        queryClient.invalidateQueries({queryKey: QUERY_KEY}),
        queryClient.invalidateQueries({queryKey: ["/api/permissions/mine"]}),
        queryClient.invalidateQueries({queryKey: ["/api/channex/access"]}),
      ]);
      setFeedback(prev => ({...prev, [`${role}:${resourceKey}`]: "Guardado"}));
    },
    onError: (e: Error, {role, resourceKey}) => {
      setFeedback(prev => ({...prev, [`${role}:${resourceKey}`]: "No se guardó. Reintentá."}));
      toast({title: "No se pudo guardar el permiso", description: e.message, variant: "destructive"});
    },
  });
  const createRole = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/admin/roles", {name, resourceKeys: selectedPermissions});
      return response.json() as Promise<{id:string; name:string}>;
    },
    onSuccess: async role => {
      await Promise.all([queryClient.invalidateQueries({queryKey:QUERY_KEY}), queryClient.invalidateQueries({queryKey:["/api/roles"]})]);
      setRoleFilter(role.id); setAccessFilter("all"); setName(""); setSelectedPermissions([]); setCreating(false);
      toast({title:"Rol creado", description:role.name});
    },
    onError: (e: Error) => toast({title:"No se pudo crear el rol", description:e.message, variant:"destructive"}),
  });
  const toggleArea = (area: string) => {
    if (searching) {
      setSearchCollapsed(previous => {
        const areas = previous.signature === searchSignature ? previous.areas : [];
        return {signature:searchSignature, areas:areas.includes(area) ? areas.filter(a => a !== area) : [...areas, area]};
      });
    } else setOpenAreas(prev => prev.includes(area) ? prev.filter(a => a !== area) : [...prev, area]);
  };

  return <div className="mx-auto max-w-[1600px] space-y-5 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-3 text-primary"><ShieldCheck className="h-6 w-6" /></div>
        <div><h1 className="text-2xl font-bold">Permisos por Rol</h1>
          <p className="mt-1 text-sm text-muted-foreground">Elegí un rol y abrí el área que querés revisar. Los cambios se aplican al instante.</p></div>
      </div>
      {data && <Button variant="outline" onClick={() => setCreating(!creating)}>{creating ? "Cancelar nuevo rol" : "Nuevo rol"}</Button>}
    </div>
    {error && <p role="alert" className="rounded-lg border border-destructive p-4 text-destructive">No se pudo consultar la configuración de permisos.</p>}
    {data && <Card className="top-0 z-20 shadow-sm sm:sticky">
      <CardContent className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_2fr_1fr_1fr]">
          <label className="grid gap-1 text-sm font-medium">Mostrar rol
            <select aria-label="Mostrar rol" className="h-10 min-w-0 rounded-md border bg-background px-3" value={selectedRole} onChange={e => {setRoleFilter(e.target.value); setAccessFilter("all");}}>
              {data.roles.map(role => <option key={role} value={role}>{label(role)}</option>)}
              <option value="">Todos los roles · comparar</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">Buscar permiso
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input className="h-10 pl-9" placeholder="Nombre, acción o área…" value={filter} onChange={e => setFilter(e.target.value)} data-testid="input-filtro-permisos" /></div>
          </label>
          <label className="grid gap-1 text-sm font-medium">Área
            <select aria-label="Área" className="h-10 min-w-0 rounded-md border bg-background px-3" value={areaFilter} onChange={e => setAreaFilter(e.target.value)}>
              <option value="">Todas las áreas</option>{sections.map(area => <option key={area.name}>{area.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">Estado del permiso
            <select aria-label="Estado del permiso" className="h-10 rounded-md border bg-background px-3" disabled={!selectedRole} value={accessFilter} onChange={e => setAccessFilter(e.target.value)}>
              <option value="all">Todos</option><option value="enabled">Habilitados</option><option value="disabled">Sin habilitar</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="text-sm text-muted-foreground">{selectedRole ? <><strong className="text-foreground">{label(selectedRole)}</strong> · {sections.flatMap(a => a.items).filter(i => granted(selectedRole, i.resourceKey)).length} de {data.catalog.length} permisos habilitados</> : "Comparación de roles · deslizá la tabla para ver todas las columnas"}</p>
          <div className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => {setOpenAreas(sections.map(a => a.name)); setSearchCollapsed({signature:searchSignature, areas:[]});}}>Expandir todo</Button>
            <Button size="sm" variant="ghost" onClick={() => {setOpenAreas([]); setSearchCollapsed({signature:searchSignature, areas:filteredSections.map(a => a.name)});}}>Plegar todo</Button></div>
        </div>
      </CardContent>
    </Card>}
      {creating && data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Crear rol de usuario</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!createRole.isPending) createRole.mutate();
              }}
            >
              <label className="grid gap-1 text-sm">
                Nombre del rol
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  minLength={3}
                  maxLength={80}
                  required
                  autoFocus
                  placeholder="Ej.: Coordinación de eventos"
                />
              </label>
              <p className="text-sm text-muted-foreground">
                Seleccioná sus permisos iniciales. No modifica otros roles ni
                asigna usuarios automáticamente. También podés crearlo sin
                accesos y configurarlos después.
              </p>
              <div className="grid max-h-72 gap-2 overflow-y-auto rounded-md border p-3">
                {sections.map(({ name: section, items }) => (
                  <details key={section}>
                    <summary className="cursor-pointer text-sm font-medium">
                      {section}
                    </summary>
                    <div className="grid gap-2 py-2">
                      {items.map((item) => (
                        <label
                          className="flex items-start gap-2 text-sm"
                          key={item.resourceKey}
                        >
                          <input
                            type="checkbox"
                            disabled={CUSTOM_ROLE_ADMIN_ONLY.has(
                              item.resourceKey,
                            )}
                            checked={selectedPermissions.includes(
                              item.resourceKey,
                            )}
                            onChange={() =>
                              setSelectedPermissions((prev) =>
                                prev.includes(item.resourceKey)
                                  ? prev.filter((k) => k !== item.resourceKey)
                                  : [...prev, item.resourceKey],
                              )
                            }
                          />
                          {item.label}
                        </label>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedPermissions.length} permisos seleccionados. Las
                funciones reservadas al administrador conservan sus controles.
              </p>
              <Button
                type="submit"
                disabled={createRole.isPending}
                className="justify-self-start"
              >
                {createRole.isPending ? "Creando rol…" : "Crear rol"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

    {isLoading && <p role="status" className="p-4 text-muted-foreground">Cargando permisos…</p>}
    {data && !filteredSections.length && <div className="rounded-xl border border-dashed p-8 text-center"><p>No hay permisos que coincidan con los filtros.</p><Button variant="ghost" onClick={() => {setFilter(""); setAreaFilter(""); setAccessFilter("all");}}>Limpiar filtros</Button></div>}
    <div className="space-y-3">
      {filteredSections.map(area => {
        const open = searching ? !(searchCollapsed.signature === searchSignature && searchCollapsed.areas.includes(area.name)) : openAreas.includes(area.name);
        const full = sections.find(a => a.name === area.name)!;
        const enabled = selectedRole ? full.items.filter(i => granted(selectedRole, i.resourceKey)).length : 0;
        const id = `permission-area-${encodeURIComponent(area.name)}`;
        return <section key={area.name} className="overflow-hidden rounded-xl border bg-card shadow-sm" aria-label={area.name}>
          <button type="button" className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-muted/40 sm:p-5"
            aria-expanded={open} aria-controls={id} onClick={() => toggleArea(area.name)}>
            <ChevronDown className={`h-5 w-5 shrink-0 text-primary transition-transform ${open ? "" : "-rotate-90"}`} />
            <span className="min-w-0 flex-1 font-semibold">{area.name}</span>
            <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{selectedRole ? `${enabled}/${full.items.length} habilitados` : `${full.items.length} permisos`}</span>
          </button>
          {open && <div id={id} className="border-t">
            {area.name === "Revenue Management" && <p className="bg-primary/5 px-4 py-3 text-sm text-muted-foreground">Para usar Revenue, habilitá el acceso al módulo y la consulta. Los eventos, las tarifas de competencia y la configuración se asignan por separado.</p>}
            <div className="max-h-[65vh] overflow-auto">
              <table className={`w-full border-collapse text-sm ${roles.length > 1 ? "min-w-[680px]" : ""}`}>
                <thead className="sticky top-0 z-10 bg-muted"><tr>
                  <th className="sticky left-0 z-10 bg-muted px-4 py-3 text-left font-medium">Permiso</th>
                  {roles.map(role => <th key={role} className="min-w-[110px] px-3 py-3 text-center font-medium">{label(role)}</th>)}
                </tr></thead>
                <tbody>
                  {PERMISSION_GROUPS.map(group => {
                    const items = area.items.filter(item => permissionGroup(item) === group);
                    if (!items.length) return null;
                    return <Fragment key={group}>
                      <tr><th colSpan={roles.length + 1} className="bg-muted/30 px-4 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</th></tr>
                      {items.map(item => <tr key={item.resourceKey} className="border-b last:border-0 hover:bg-muted/20" data-testid={`row-permiso-${item.resourceKey}`}>
                        <td className={`px-4 py-3 ${roles.length > 1 ? "sticky left-0 bg-card" : ""}`}><span className="block min-w-[140px]">{item.label}</span></td>
                        {roles.map(role => {
                          const key = `${role}:${item.resourceKey}`;
                          const fixedAdmin = role === "admin" && item.resourceKey.startsWith("api:ota:");
                          const restricted = isCustomRole(role) && CUSTOM_ROLE_ADMIN_ONLY.has(item.resourceKey);
                          const locked = fixedAdmin || restricted;
                          const help = fixedAdmin ? "Acceso permanente de Admin" : restricted ? "Reservado a roles del sistema" : undefined;
                          return <td key={role} className="px-3 py-3 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <Checkbox checked={granted(role, item.resourceKey)} disabled={toggleMutation.isPending || locked}
                                aria-label={`${item.label} · ${label(role)}`} aria-describedby={help ? `${id}-${role}-${encodeURIComponent(item.resourceKey)}` : undefined}
                                onCheckedChange={value => toggleMutation.mutate({role, resourceKey:item.resourceKey, grant:value === true})}
                                data-testid={`checkbox-permiso-${role}-${item.resourceKey}`} />
                              {locked && <LockKeyhole className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
                            </div>
                            {help && <p id={`${id}-${role}-${encodeURIComponent(item.resourceKey)}`} className="mx-auto mt-1 max-w-36 text-xs text-muted-foreground">{help}</p>}
                            {feedback[key] && <p role="status" className={`mt-1 text-xs ${feedback[key].startsWith("No") ? "text-destructive" : "text-muted-foreground"}`}>{feedback[key]}</p>}
                          </td>;
                        })}
                      </tr>)}
                    </Fragment>;
                  })}
                </tbody>
              </table>
            </div>
          </div>}
        </section>;
      })}
    </div>
  </div>;
}
