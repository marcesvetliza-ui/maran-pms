import { CUSTOM_ROLE_ADMIN_ONLY, isCustomRole } from "@shared/user-roles";
import { Fragment, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ShieldCheck } from "lucide-react";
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

export default function AdminPermisosPage() {
  const { toast } = useToast();
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(""),
    [selectedPermissions, setSelectedPermissions] = useState<string[]>([]),
    [roleFilter, setRoleFilter] = useState("");
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery<PermissionsCatalogResponse>({
    queryKey: QUERY_KEY,
  });

  const grantSet = useMemo(() => {
    const s = new Set<string>();
    for (const g of data?.grants ?? []) s.add(`${g.role}:${g.resourceKey}`);
    return s;
  }, [data]);

  const sections = useMemo(() => {
    const bySection = new Map<
      string,
      Array<{ resourceKey: string; label: string }>
    >();
    for (const item of data?.catalog ?? []) {
      if (!bySection.has(item.section)) bySection.set(item.section, []);
      bySection.get(item.section)!.push(item);
    }
    return [...bySection.entries()];
  }, [data]);

  const filteredSections = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return sections;
    return sections
      .map(
        ([section, items]) =>
          [
            section,
            items.filter(
              (i) =>
                i.label.toLowerCase().includes(q) ||
                section.toLowerCase().includes(q),
            ),
          ] as [string, typeof items],
      )
      .filter(([, items]) => items.length > 0);
  }, [sections, filter]);

  const toggleMutation = useMutation({
    mutationFn: ({
      role,
      resourceKey,
      grant,
    }: {
      role: string;
      resourceKey: string;
      grant: boolean;
    }) =>
      apiRequest(
        "POST",
        `/api/admin/role-permissions/${grant ? "grant" : "revoke"}`,
        { role, resourceKey },
      ),
    onMutate: ({ role, resourceKey }) =>
      setPendingKey(`${role}:${resourceKey}`),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["/api/permissions/mine"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/channex/access"] }),
      ]);
    },
    onError: (e: any) =>
      toast({ title: "Error", description: e.message, variant: "destructive" }),
    onSettled: () => setPendingKey(null),
  });

  const createRole = useMutation({
    mutationFn: async () => {
      const r = await apiRequest("POST", "/api/admin/roles", {
        name,
        resourceKeys: selectedPermissions,
      });
      return r.json() as Promise<{ id: string; name: string }>;
    },
    onSuccess: async (role) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["/api/roles"] }),
      ]);
      setRoleFilter(role.id);
      setName("");
      setSelectedPermissions([]);
      setCreating(false);
      toast({ title: "Rol creado", description: role.name });
    },
    onError: (error: any) =>
      toast({
        title: "No se pudo crear el rol",
        description: error.message,
        variant: "destructive",
      }),
  });
  const roles = (data?.roles ?? []).filter(
    (role) => !roleFilter || role === roleFilter,
  );
  const label = (role: string) =>
    data?.roleLabels?.[role] ?? ROLE_LABELS[role] ?? role;

  return (
    <div className="p-6 max-w-full mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <ShieldCheck className="h-7 w-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">Permisos por Rol</h1>
          <p className="text-sm text-muted-foreground">
            Qué puede ver y qué acciones puede realizar cada rol. Los cambios se
            aplican al instante.
          </p>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Para usar Revenue, habilitá el acceso al módulo y la consulta. Los
        permisos de eventos, tarifas de competencia y configuración se asignan
        por separado.
      </p>

      {error && (
        <p role="alert" className="text-destructive">
          No se pudo consultar la configuración de permisos.
        </p>
      )}
      {data && (
        <div className="flex flex-wrap items-end gap-3">
          <Button onClick={() => setCreating(!creating)}>
            {creating ? "Cancelar nuevo rol" : "Nuevo rol"}
          </Button>
          <label className="grid gap-1 text-sm">
            Mostrar rol
            <select
              className="h-9 rounded-md border bg-background px-2"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="">Todos los roles</option>
              {data.roles.map((role) => (
                <option key={role} value={role}>
                  {label(role)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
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
                {sections.map(([section, items]) => (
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

      <Input
        placeholder="Buscar sección o ítem…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className="max-w-sm"
        data-testid="input-filtro-permisos"
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Matriz de permisos</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando…</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b text-muted-foreground text-xs uppercase">
                    <th className="text-left py-2 px-3 font-medium sticky left-0 bg-background z-10">
                      Ítem
                    </th>
                    {roles.map((role) => (
                      <th
                        key={role}
                        className="text-center py-2 px-2 font-medium whitespace-nowrap"
                      >
                        {label(role)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredSections.map(([section, items]) => (
                    <Fragment key={section}>
                      <tr className="bg-muted/40">
                        <td
                          colSpan={roles.length + 1}
                          className="py-1.5 px-3 font-semibold text-xs sticky left-0 bg-muted/40"
                        >
                          {section}
                        </td>
                      </tr>
                      {items.map((item) => (
                        <tr
                          key={item.resourceKey}
                          className="border-b hover:bg-muted/20 transition-colors"
                          data-testid={`row-permiso-${item.resourceKey}`}
                        >
                          <td className="py-2 px-3 sticky left-0 bg-background">
                            {item.label}
                          </td>
                          {roles.map((role) => {
                            const key = `${role}:${item.resourceKey}`;
                            const fixedAdmin =
                              role === "admin" &&
                              item.resourceKey.startsWith("api:ota:");
                            const checked = fixedAdmin || grantSet.has(key);
                            const isPending =
                              pendingKey === key && toggleMutation.isPending;
                            return (
                              <td key={role} className="text-center py-2 px-2">
                                <Checkbox
                                  checked={checked}
                                  disabled={
                                    isPending ||
                                    fixedAdmin ||
                                    (isCustomRole(role) &&
                                      CUSTOM_ROLE_ADMIN_ONLY.has(
                                        item.resourceKey,
                                      ))
                                  }
                                  onCheckedChange={(value) =>
                                    toggleMutation.mutate({
                                      role,
                                      resourceKey: item.resourceKey,
                                      grant: !!value,
                                    })
                                  }
                                  data-testid={`checkbox-permiso-${role}-${item.resourceKey}`}
                                />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
