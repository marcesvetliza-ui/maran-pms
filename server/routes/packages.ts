import type { Express } from "express";
import { storage } from "../db-storage";
import { db, withDatabaseTransaction } from "../db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  packageOccupancyPricesInput,
  normalizePackageMoney,
} from "@shared/packagePricing";
import { packagePartsInput, savePackageParts } from "../packageCatalog";
import { packageValidationMessage } from "@shared/packageServices";

function normalizeDecimal(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number")
    return Number.isFinite(value) ? value.toFixed(2) : null;

  const raw = String(value).trim();
  // Accept both API decimals (1234.56) and values formatted for Argentina
  // (1.234,56), since this endpoint is also called by older clients.
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw;
  const numeric = Number(normalized);
  return Number.isFinite(numeric) ? numeric.toFixed(2) : null;
}

function catalogError(res: any, error: any, message: string) {
  return res
    .status(error instanceof z.ZodError ? 400 : error?.statusCode || 500)
    .json({
      error:
        error instanceof z.ZodError
          ? packageValidationMessage(error)
          : error?.statusCode
            ? error.message
            : message,
    });
}
export function registerPackagesRoutes(app: Express) {
  app.get("/api/packages", async (req, res) => {
    try {
      const packages = await storage.getPackages();
      res.json(packages);
    } catch (error) {
      res.status(500).json({ error: "Error fetching packages" });
    }
  });

  app.get("/api/packages/active", async (req, res) => {
    try {
      const packages = await storage.getActivePackages();
      res.json(packages);
    } catch (error) {
      res.status(500).json({ error: "Error fetching active packages" });
    }
  });

  app.get("/api/packages/:id", async (req, res) => {
    try {
      const pkg = await storage.getPackage(req.params.id);
      if (!pkg) return res.status(404).json({ error: "Package not found" });
      res.json(pkg);
    } catch (error) {
      res.status(500).json({ error: "Error fetching package" });
    }
  });

  app.post("/api/packages", async (req, res) => {
    try {
      const {
        name,
        description,
        roomTypeId,
        nights,
        basePrice,
        discountPercent,
        validFrom,
        validUntil,
        status,
        includedServices,
        terms,
      } = req.body;
      if (!name || !basePrice) {
        return res
          .status(400)
          .json({ error: "Name and base price are required" });
      }
      const parts = packagePartsInput.parse(req.body);
      const code = storage.generatePackageCode();
      const pkg = await withDatabaseTransaction(async () => {
        const saved = await storage.createPackage({
          code,
          name,
          description,
          roomTypeId,
          nights: nights || 1,
          basePrice: normalizeDecimal(basePrice) ?? "0.00",
          discountPercent: normalizeDecimal(discountPercent),
          validFrom,
          validUntil,
          status: status || "active",
          includedServices,
          terms,
          createdAt: new Date(),
        });
        await savePackageParts(saved.id, parts);
        return parts.items || parts.roomPrices
          ? (await storage.getPackage(saved.id))!
          : saved;
      });
      res.status(201).json(pkg);
    } catch (error) {
      catalogError(res, error, "No se pudo crear el paquete");
    }
  });

  app.patch("/api/packages/:id", async (req, res) => {
    try {
      const parts = packagePartsInput.parse(req.body);
      const { items: _items, roomPrices: _prices, ...updates } = req.body;
      if (updates.basePrice !== undefined) {
        updates.basePrice = normalizeDecimal(updates.basePrice);
      }
      if (updates.discountPercent !== undefined) {
        updates.discountPercent = normalizeDecimal(updates.discountPercent);
      }
      const pkg = await withDatabaseTransaction(async () => {
        await db.execute(
          sql`SELECT id FROM packages WHERE id=${req.params.id} FOR UPDATE`,
        );
        const saved = Object.keys(updates).length
          ? await storage.updatePackage(req.params.id, updates)
          : await storage.getPackage(req.params.id);
        if (!saved) return undefined;
        await savePackageParts(saved.id, parts);
        return parts.items || parts.roomPrices
          ? storage.getPackage(saved.id)
          : saved;
      });
      if (!pkg) return res.status(404).json({ error: "Package not found" });
      res.json(pkg);
    } catch (error) {
      catalogError(res, error, "No se pudo actualizar el paquete");
    }
  });

  app.delete("/api/packages/:id", async (req, res) => {
    try {
      await storage.deletePackage(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting package" });
    }
  });

  app.post("/api/packages/:id/duplicate", async (req, res) => {
    try {
      const duplicated = await withDatabaseTransaction(async () => {
        const original = await storage.getPackage(req.params.id);
        if (!original) return undefined;
        const code = storage.generatePackageCode();
        const pkg = await storage.createPackage({
          code,
          name: `${original.name} (Copia)`,
          description: original.description,
          roomTypeId: original.roomTypeId,
          nights: original.nights,
          basePrice: original.basePrice,
          discountPercent: original.discountPercent,
          validFrom: original.validFrom,
          validUntil: original.validUntil,
          status: "inactive",
          includedServices: original.includedServices,
          terms: original.terms,
          createdAt: new Date(),
        });
        if (original.items && original.items.length > 0) {
          for (const item of original.items) {
            await storage.createPackageItem({
              packageId: pkg.id,
              itemType: item.itemType,
              description: item.description,
              quantity: item.quantity,
              unitValue: item.unitValue,
            });
          }
        }
        if (original.roomPrices && original.roomPrices.length > 0) {
          for (const rp of original.roomPrices) {
            await storage.createPackageRoomPrice({
              packageId: pkg.id,
              roomTypeId: rp.roomTypeId,
              price: rp.price,
              extraAmount: rp.extraAmount,
              occupancyPrices: rp.occupancyPrices ?? {},
            });
          }
        }
        return storage.getPackage(pkg.id);
      });
      if (!duplicated)
        return res.status(404).json({ error: "Package not found" });
      res.status(201).json(duplicated);
    } catch (error) {
      res.status(500).json({ error: "Error duplicating package" });
    }
  });

  // Package Room Prices endpoints
  app.get("/api/packages/:packageId/room-prices", async (req, res) => {
    try {
      const prices = await storage.getPackageRoomPrices(req.params.packageId);
      res.json(prices);
    } catch (error) {
      res.status(500).json({ error: "Error fetching package room prices" });
    }
  });

  app.post("/api/packages/:packageId/room-prices", async (req, res) => {
    try {
      const { roomTypeId, price, extraAmount } = req.body;
      const occupancyPrices =
        req.body.occupancyPrices === undefined
          ? undefined
          : packageOccupancyPricesInput.parse(req.body.occupancyPrices);
      if (
        !roomTypeId ||
        price === undefined ||
        price === null ||
        price === ""
      ) {
        return res
          .status(400)
          .json({ error: "roomTypeId and price are required" });
      }
      const normalizedPrice = normalizePackageMoney(price);
      if (!normalizedPrice) {
        return res.status(400).json({ error: "price must be a valid number" });
      }
      const created = await storage.createPackageRoomPrice({
        packageId: req.params.packageId,
        roomTypeId,
        price: normalizedPrice,
        extraAmount: normalizeDecimal(extraAmount) ?? "0.00",
        ...(occupancyPrices === undefined ? {} : { occupancyPrices }),
      });
      res.status(201).json(created);
    } catch (error) {
      catalogError(res, error, "No se pudo guardar el precio de la habitación");
    }
  });

  app.patch("/api/package-room-prices/:id", async (req, res) => {
    try {
      const { price, extraAmount } = req.body;
      const occupancyPrices =
        req.body.occupancyPrices === undefined
          ? undefined
          : packageOccupancyPricesInput.parse(req.body.occupancyPrices);
      const normalizedPrice =
        price === undefined ? undefined : normalizePackageMoney(price);
      if (normalizedPrice === null)
        return res.status(400).json({ error: "Ingresá un precio válido" });
      const updated = await storage.updatePackageRoomPrice(req.params.id, {
        ...(normalizedPrice === undefined ? {} : { price: normalizedPrice }),
        ...(extraAmount == null
          ? {}
          : { extraAmount: normalizeDecimal(extraAmount) ?? "0.00" }),
        ...(occupancyPrices === undefined ? {} : { occupancyPrices }),
      });
      if (!updated) return res.status(404).json({ error: "Price not found" });
      res.json(updated);
    } catch (error) {
      catalogError(
        res,
        error,
        "No se pudo actualizar el precio de la habitación",
      );
    }
  });

  app.delete("/api/package-room-prices/:id", async (req, res) => {
    try {
      await storage.deletePackageRoomPrice(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting package room price" });
    }
  });

  app.patch("/api/packages/:id/toggle-status", async (req, res) => {
    try {
      const pkg = await storage.getPackage(req.params.id);
      if (!pkg) return res.status(404).json({ error: "Package not found" });
      const newStatus = pkg.status === "active" ? "inactive" : "active";
      const updated = await storage.updatePackage(req.params.id, {
        status: newStatus,
      });
      res.json(updated);
    } catch (error) {
      res.status(500).json({ error: "Error toggling package status" });
    }
  });

  app.get("/api/packages/:packageId/items", async (req, res) => {
    try {
      const items = await storage.getPackageItems(req.params.packageId);
      res.json(items);
    } catch (error) {
      res.status(500).json({ error: "Error fetching package items" });
    }
  });

  app.post("/api/packages/:packageId/items", async (req, res) => {
    try {
      const { itemType, description, quantity, unitValue } = req.body;
      if (!itemType || !description) {
        return res
          .status(400)
          .json({ error: "Item type and description are required" });
      }
      const item = await storage.createPackageItem({
        packageId: req.params.packageId,
        itemType,
        description,
        quantity: quantity || 1,
        unitValue: unitValue ? String(unitValue) : null,
      });
      res.status(201).json(item);
    } catch (error) {
      res.status(500).json({ error: "Error creating package item" });
    }
  });

  app.patch("/api/package-items/:id", async (req, res) => {
    try {
      const updates = { ...req.body };
      if (updates.unitValue) updates.unitValue = String(updates.unitValue);
      const item = await storage.updatePackageItem(req.params.id, updates);
      if (!item)
        return res.status(404).json({ error: "Package item not found" });
      res.json(item);
    } catch (error) {
      res.status(500).json({ error: "Error updating package item" });
    }
  });

  app.delete("/api/package-items/:id", async (req, res) => {
    try {
      await storage.deletePackageItem(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting package item" });
    }
  });
}
