import { z } from "zod";

export const EQUIPMENT_MANAGE = "api:maintenance:equipment-manage";
export const equipmentStates = {
  operational: "Operativo",
  repair: "En reparación",
  out_of_service: "Fuera de servicio",
  retired: "Dado de baja",
} as const;
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
export const equipmentInput = z
  .object({
    name: z.string().trim().min(1, "Ingresá un nombre").max(160),
    roomId: optionalText(128),
    location: optionalText(250),
    category: optionalText(100),
    brand: optionalText(100),
    model: optionalText(100),
    serialNumber: optionalText(160),
    status: z
      .enum(["operational", "repair", "out_of_service", "retired"])
      .default("operational"),
    notes: optionalText(4000),
  })
  .strict()
  .refine((value) => !!value.roomId || !!value.location, {
    message: "Elegí una habitación o indicá una ubicación",
    path: ["location"],
  });
export type EquipmentInput = z.infer<typeof equipmentInput>;
export type MaintenanceEquipment = EquipmentInput & {
  id: string;
  code: string;
  version: number;
  roomNumber: string | null;
  createdAt: string;
  updatedAt: string;
};
export type EquipmentOrder = {
  id: string;
  orderCode: string;
  title: string;
  description: string | null;
  status: string;
  reportedBy: string | null;
  reportedAt: string;
  completedAt: string | null;
  completedBy: string | null;
  notes: string | null;
  actualCost: string | null;
  location: string | null;
  roomId: string | null;
};
export type EquipmentEvent = {
  id: string;
  kind:
    | "created"
    | "edited"
    | "linked"
    | "unlinked"
    | "order_updated"
    | "order_deleted";
  actor: string | null;
  createdAt: string;
  before: Record<string, any> | null;
  after: Record<string, any> | null;
};
export type EquipmentDetail = {
  equipment: MaintenanceEquipment;
  orders: EquipmentOrder[];
  events: EquipmentEvent[];
};
