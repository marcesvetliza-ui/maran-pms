import type { Express } from "express";
import { requireAuth, requirePermission } from "../auth";
import {
  groupBlockDeleteSchema,
  groupSlotReleaseSchema,
  groupRestoreChoiceSchema,
  groupRestoreConfirmSchema,
} from "@shared/groupBlockLifecycle";
import {
  previewGroupBlockDeletion,
  previewGroupSlotRelease,
  releaseReviewedGroupSlot,
  deleteReviewedGroupBlock,
  previewGroupRestoration,
  restoreGroupReservations,
} from "../groupBlockLifecycle";

export function registerGroupBlockLifecycleRoutes(app: Express) {
  const guards = [requireAuth, requirePermission("sidebar:/groups")];
  const errorResponse = (res: any, error: any) =>
    res.status(error.statusCode || 500).json(
      error.response || {
        error: error.statusCode
          ? error.message
          : "No se pudo completar la operación. No se guardaron cambios.",
      },
    );
  app.get(
    "/api/group-blocks/:id/release-slot-preview",
    ...guards,
    async (req, res) => {
      try {
        res.json(await previewGroupSlotRelease(req.params.id));
      } catch (error) {
        errorResponse(res, error);
      }
    },
  );
  app.post(
    "/api/group-blocks/:id/release-slot",
    ...guards,
    async (req, res) => {
      const parsed = groupSlotReleaseSchema.safeParse(req.body);
      if (!parsed.success)
        return res
          .status(400)
          .json({
            error: "Revisá el cupo, indicá un motivo y confirmá su liberación.",
          });
      try {
        res.json(
          await releaseReviewedGroupSlot(req.params.id, parsed.data, {
            id: req.user?.id,
            name: req.user?.username || "Sistema",
          }),
        );
      } catch (error) {
        errorResponse(res, error);
      }
    },
  );
  app.get(
    "/api/group-blocks/:id/delete-preview",
    ...guards,
    async (req, res) => {
      try {
        res.json(await previewGroupBlockDeletion(req.params.id));
      } catch (error) {
        errorResponse(res, error);
      }
    },
  );
  app.delete("/api/group-blocks/:id", ...guards, async (req, res) => {
    const hasBody = req.body && Object.keys(req.body).length > 0;
    const parsed = hasBody ? groupBlockDeleteSchema.safeParse(req.body) : null;
    if (parsed && !parsed.success)
      return res.status(400).json({
        error:
          "Revisá el bloque, indicá el motivo y confirmá los cupos que se cancelarán.",
      });
    try {
      await deleteReviewedGroupBlock(
        req.params.id,
        parsed?.success ? parsed.data : {},
        { id: req.user?.id, name: req.user?.username || "Sistema" },
      );
      res.sendStatus(204);
    } catch (error) {
      errorResponse(res, error);
    }
  });
  app.post(
    "/api/groups/:groupId/restore-preview",
    ...guards,
    async (req, res) => {
      const parsed = groupRestoreChoiceSchema.safeParse(req.body);
      if (!parsed.success)
        return res
          .status(400)
          .json({ error: "Elegí las reservas canceladas y sus habitaciones." });
      try {
        res.json(
          await previewGroupRestoration(req.params.groupId, parsed.data),
        );
      } catch (error) {
        errorResponse(res, error);
      }
    },
  );
  app.post(
    "/api/groups/:groupId/restore-reservations",
    ...guards,
    async (req, res) => {
      const parsed = groupRestoreConfirmSchema.safeParse(req.body);
      if (!parsed.success)
        return res.status(400).json({
          error:
            "Revisá la recuperación, indicá un motivo y confirmá la conservación del contrato.",
        });
      try {
        res.json(
          await restoreGroupReservations(req.params.groupId, parsed.data, {
            id: req.user?.id,
            name: req.user?.username || "Sistema",
          }),
        );
      } catch (error) {
        errorResponse(res, error);
      }
    },
  );
}
