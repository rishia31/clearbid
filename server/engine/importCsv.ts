// Bulk import from a CSV export (Vendoo, List Perfectly, or a spreadsheet).
// Header names are matched case-insensitively; money columns accept "$45" or "45.00".
//
// Required: sku, title, floor, target
// Optional: description, brand, size, condition, category, photo_url, cogs, shipping_subsidy,
//           platforms ("ebay|poshmark|mercari"), and <platform>_price per platform.

import { toCents } from '../domain/money.ts';
import { PLATFORMS } from '../domain/types.ts';
import type { Cents, Platform } from '../domain/types.ts';
import type { Engine } from './engine.ts';
import { UserError } from './support.ts';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export interface ImportReport {
  created: number;
  skipped: Array<{ row: number; sku: string; reason: string }>;
  errors: Array<{ row: number; reason: string }>;
  published: number;
}

export async function importCsv(engine: Engine, text: string, publishByDefault: Platform[] = []): Promise<ImportReport> {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  if (rows.length < 2) throw new UserError('The CSV needs a header row and at least one item.');
  const header = rows[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const col = (name: string) => header.indexOf(name);
  for (const required of ['sku', 'title', 'floor', 'target']) {
    if (col(required) < 0) throw new UserError(`Missing column "${required}".`);
  }
  const report: ImportReport = { created: 0, skipped: [], errors: [], published: 0 };
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!;
    const get = (name: string) => (col(name) >= 0 ? (cells[col(name)] ?? '').trim() : '');
    const money = (name: string): Cents | undefined => (get(name) ? toCents(get(name)) : undefined);
    const sku = get('sku');
    try {
      if (engine.store.itemBySku(sku)) {
        report.skipped.push({ row: r + 1, sku, reason: 'SKU already exists' });
        continue;
      }
      const item = engine.createItem({
        sku,
        title: get('title'),
        description: get('description'),
        brand: get('brand'),
        size: get('size'),
        condition: get('condition'),
        category: get('category'),
        photoUrl: get('photo_url'),
        cogsCents: money('cogs') ?? 0,
        floorNetCents: money('floor')!,
        targetNetCents: money('target')!,
        shippingSubsidyCents: money('shipping_subsidy') ?? 0,
      });
      report.created++;
      const listed = get('platforms')
        ? (get('platforms')
            .split(/[|;/ ]+/)
            .map((p) => p.trim().toLowerCase())
            .filter((p): p is Platform => (PLATFORMS as readonly string[]).includes(p)))
        : publishByDefault;
      if (listed.length) {
        const prices: Partial<Record<Platform, Cents>> = {};
        for (const p of listed) {
          const v = money(`${p}_price`);
          if (v !== undefined) prices[p] = v;
        }
        const results = await engine.publish(item.id, listed, prices);
        report.published += results.filter((x) => x.ok).length;
        for (const x of results.filter((x) => !x.ok)) report.errors.push({ row: r + 1, reason: `${sku} on ${x.platform}: ${x.error}` });
      }
    } catch (err) {
      report.errors.push({ row: r + 1, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return report;
}
