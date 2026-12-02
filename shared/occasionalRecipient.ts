export type OccasionalRecipientSave =
  | { type: "company" }
  | { type: "guest"; firstName: string; lastName: string };
export const recipientDigits = (value: unknown) =>
  String(value || "").replace(/\D/g, "");
export const recipientName = (value: unknown) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("es");
export const recipientVat = (value: unknown) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^monotributista$/, "monotributo");

/** Manual entry still has to identify the fiscal recipient; saving is independent. */
export function occasionalRecipientError(
  client: any,
  save?: OccasionalRecipientSave,
): { field: string; message: string } | null {
  if (!client || typeof client !== "object" || Array.isArray(client))
    return {
      field: "razonSocial",
      message: "Completá los datos fiscales del receptor.",
    };
  for (const [field, limit] of [
    ["razonSocial", 300],
    ["cuit", 30],
    ["dni", 20],
    ["condicionIva", 50],
    ["domicilio", 500],
  ] as const) {
    if (
      client[field] !== undefined &&
      (typeof client[field] !== "string" || client[field].length > limit)
    )
      return { field, message: "Revisá este dato del receptor." };
  }
  if (!String(client?.razonSocial || "").trim())
    return {
      field: "razonSocial",
      message: "Completá el nombre o razón social.",
    };
  if (client.cuit && !/^[\d\s-]+$/.test(client.cuit))
    return { field: "cuit", message: "El CUIT sólo admite números y guiones." };
  if (client.dni && !/^\d+$/.test(client.dni))
    return { field: "dni", message: "El DNI sólo admite números." };
  const cuit = recipientDigits(client.cuit),
    dni = recipientDigits(client.dni),
    vat = recipientVat(client.condicionIva);
  if (cuit && cuit.length !== 11)
    return { field: "cuit", message: "El CUIT debe tener 11 dígitos." };
  if (dni && !/^\d{7,8}$/.test(dni))
    return { field: "dni", message: "El DNI debe tener 7 u 8 dígitos." };
  if (
    ![
      "responsable_inscripto",
      "exento",
      "consumidor_final",
      "no_responsable",
      "monotributo",
    ].includes(vat)
  )
    return {
      field: "condicionIva",
      message: "Elegí una condición IVA válida.",
    };
  if (vat !== "consumidor_final" && cuit.length !== 11)
    return {
      field: "cuit",
      message: "Completá el CUIT del receptor para esta condición IVA.",
    };
  if (save) {
    if (save.type !== "company" && save.type !== "guest")
      return {
        field: "saveRecipient",
        message: "Elegí dónde guardar al cliente.",
      };
    if (save.type === "company" && cuit.length !== 11)
      return {
        field: "cuit",
        message: "Para guardar una empresa u organización, completá su CUIT.",
      };
    if (save.type === "guest") {
      if (
        typeof save.firstName !== "string" ||
        typeof save.lastName !== "string" ||
        !save.firstName.trim() ||
        !save.lastName.trim() ||
        save.firstName.length > 150 ||
        save.lastName.length > 150
      )
        return {
          field: "saveRecipient",
          message: "Completá nombre y apellido para guardar al huésped.",
        };
      if (
        recipientName(`${save.firstName} ${save.lastName}`) !==
        recipientName(client.razonSocial)
      )
        return {
          field: "saveRecipient",
          message:
            "El nombre y apellido deben coincidir con el receptor del comprobante.",
        };
      if (!cuit && !dni)
        return {
          field: "dni",
          message: "Para guardar al huésped, completá su DNI o CUIT.",
        };
    }
  }
  return null;
}
