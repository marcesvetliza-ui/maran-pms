import type { ManualDocument, ManualTopic } from "./manual-library";

// Original PDF paths keep cross-document links intact. Assets are served only
// through the authenticated allowlist in server/routes/manual-library.ts.
export type MaranManualTopic = Omit<ManualTopic, "documents"> & {
  documents: (ManualDocument & { asset: string })[];
};

export const MARAN_MANUAL_TOPICS: MaranManualTopic[] = [
  {
    "id": "02-recepcion",
    "title": "Recepción y Reservas",
    "keywords": "planning ingreso check-in check-out folio reubicación traslado pendientes",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/recepcion-reservas/Maran_PMS_Recepcion_y_Reservas_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 12,
        "asset": "por-area/recepcion-reservas/Maran_PMS_Recepcion_y_Reservas_Manual_Operativo.pdf"
      },
      {
        "kind": "ficha",
        "pages": 1,
        "asset": "por-area/recepcion-reservas/Maran_PMS_Ficha_Traslado_con_Pendientes.pdf",
        "label": "Traslado con pendientes"
      }
    ]
  },
  {
    "id": "03-caja",
    "title": "Caja y cierre de turno",
    "keywords": "cobros pagos efectivo arqueo dinero turno cierre",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/caja/Maran_PMS_Caja_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 11,
        "asset": "por-area/caja/Maran_PMS_Caja_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "14-hospitalidad",
    "title": "Hospitalidad y pase de turno",
    "keywords": "preferencias alertas presentes comunicación pizarra relevo",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/hospitalidad/Maran_PMS_Hospitalidad_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 10,
        "asset": "por-area/hospitalidad/Maran_PMS_Hospitalidad_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "10-housekeeping",
    "title": "Gobernanta y Housekeeping",
    "keywords": "limpieza mucamas camaje inspección tareas planilla habitaciones",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/gobernanta-housekeeping/Maran_PMS_Gobernanta_y_Housekeeping_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 9,
        "asset": "por-area/gobernanta-housekeeping/Maran_PMS_Gobernanta_y_Housekeeping_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "11-mantenimiento",
    "title": "Mantenimiento",
    "keywords": "órdenes averías bloqueos equipos preventivo",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/mantenimiento/Maran_PMS_Mantenimiento_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 9,
        "asset": "por-area/mantenimiento/Maran_PMS_Mantenimiento_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "05-grupos",
    "title": "Grupos, empresas y agencias",
    "keywords": "bloques habitaciones cupos anticipos folio maestro presupuestos",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/grupos-empresas-agencias/Maran_PMS_Grupos_Empresas_y_Agencias_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 9,
        "asset": "por-area/grupos-empresas-agencias/Maran_PMS_Grupos_Empresas_y_Agencias_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "13-eventos",
    "title": "Eventos y convenciones",
    "keywords": "salones planning presupuesto servicios armado cargos folio",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/eventos-convenciones/Maran_PMS_Eventos_y_Convenciones_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 9,
        "asset": "por-area/eventos-convenciones/Maran_PMS_Eventos_y_Convenciones_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "06-comercial",
    "title": "Comercial y Revenue",
    "keywords": "tarifas demanda sugerencias canales motor reservas distribución",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/comercial-revenue/Maran_PMS_Comercial_y_Revenue_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 9,
        "asset": "por-area/comercial-revenue/Maran_PMS_Comercial_y_Revenue_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "04-administracion",
    "title": "Administración y Finanzas",
    "keywords": "cuentas corrientes comprobantes retenciones recibos deuda cierres",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/administracion-finanzas/Maran_PMS_Administracion_y_Finanzas_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 11,
        "asset": "por-area/administracion-finanzas/Maran_PMS_Administracion_y_Finanzas_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "12-compras-inventario",
    "title": "Compras e Inventario",
    "keywords": "artículos stock remitos depósitos proveedores compras recuentos",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/compras-inventario/Maran_PMS_Compras_e_Inventario_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 11,
        "asset": "por-area/compras-inventario/Maran_PMS_Compras_e_Inventario_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "07-restaurante",
    "title": "Restaurante",
    "keywords": "mesas comandas cocina consumos mozo salón desayunos",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/restaurant/Maran_PMS_Restaurant_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 10,
        "asset": "por-area/restaurant/Maran_PMS_Restaurant_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "19-produccion-costos",
    "title": "Producción, recetas y costos",
    "keywords": "costeador ingredientes elaboraciones rendimientos preparaciones stock desayuno",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/produccion-costos/Maran_PMS_Produccion_Recetas_y_Costos_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 10,
        "asset": "por-area/produccion-costos/Maran_PMS_Produccion_Recetas_y_Costos_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "08-spa",
    "title": "SPA y vouchers",
    "keywords": "turnos circuitos gabinetes tratamientos regalo canje insumos",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/spa-vouchers/Maran_PMS_Spa_y_Vouchers_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 10,
        "asset": "por-area/spa-vouchers/Maran_PMS_Spa_y_Vouchers_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "20-personal-asistencia",
    "title": "Personal y asistencia",
    "keywords": "recursos humanos RRHH fichajes turnos asistencia novedades",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/personal-asistencia/Maran_PMS_Personal_y_Asistencia_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 10,
        "asset": "por-area/personal-asistencia/Maran_PMS_Personal_y_Asistencia_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "15-gerencia",
    "title": "Dirección e informes",
    "keywords": "dashboard informes indicadores revenue gerencia finanzas",
    "restricted": false,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/direccion-informes/Maran_PMS_Direccion_e_Informes_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 10,
        "asset": "por-area/direccion-informes/Maran_PMS_Direccion_e_Informes_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "17-configuracion",
    "title": "Usuarios y permisos",
    "keywords": "acceso usuarios roles permisos configuración seguridad",
    "restricted": true,
    "updatedAt": "2026-12-23",
    "status": "Material de capacitación",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 2,
        "asset": "por-area/usuarios-permisos/Maran_PMS_Usuarios_y_Permisos_Guia_Rapida.pdf"
      },
      {
        "kind": "manual",
        "pages": 9,
        "asset": "por-area/usuarios-permisos/Maran_PMS_Usuarios_y_Permisos_Manual_Operativo.pdf"
      }
    ]
  },
  {
    "id": "00-biblioteca",
    "title": "Biblioteca completa e índice",
    "keywords": "todas las áreas capacitación consulta biblioteca unificada índice tareas",
    "restricted": true,
    "updatedAt": "2026-12-23",
    "status": "Incluye Usuarios y permisos · Acceso restringido",
    "edition": "Edición Maran 1.0",
    "documents": [
      {
        "kind": "guia-rapida",
        "pages": 9,
        "asset": "entrega/Maran_PMS_Indice_por_Puesto.pdf",
        "label": "Índice por tarea"
      },
      {
        "kind": "manual",
        "pages": 201,
        "asset": "entrega/Maran_PMS_Biblioteca_Completa.pdf",
        "label": "Biblioteca completa"
      }
    ]
  }
];
