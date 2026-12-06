// Demo inventory so the app has something to show on first run. Only used with the
// simulator: every listing here is published to the simulated marketplaces.

import type { Engine } from './engine/engine.ts';
import type { SimMarket } from './adapters/simulator/simMarket.ts';
import type { Platform } from './domain/types.ts';

interface DemoItem {
  sku: string;
  title: string;
  brand: string;
  size: string;
  condition: string;
  category: string;
  cogs: number;
  floor: number;
  target: number;
  platforms: Platform[];
  likers: Partial<Record<Platform, number>>;
}

const DEMO: DemoItem[] = [
  {
    sku: 'PAT-BS-M-001',
    title: 'Patagonia Better Sweater Fleece Jacket, Men\'s M, Stone Blue',
    brand: 'Patagonia',
    size: 'M',
    condition: 'Excellent used',
    category: 'Outerwear',
    cogs: 15,
    floor: 32,
    target: 45,
    platforms: ['ebay', 'poshmark', 'mercari'],
    likers: { poshmark: 2, mercari: 1 },
  },
  {
    sku: 'LEV-501-3232-002',
    title: "Vintage Levi's 501 Jeans 32x32, Made in USA, Medium Wash",
    brand: "Levi's",
    size: '32x32',
    condition: 'Good vintage',
    category: 'Jeans',
    cogs: 8,
    floor: 38,
    target: 55,
    platforms: ['ebay', 'poshmark', 'depop', 'grailed'],
    likers: { poshmark: 6, depop: 9, grailed: 3 },
  },
  {
    sku: 'NIK-DUNK-10-003',
    title: 'Nike Dunk Low Panda, Men\'s 10, Lightly Worn',
    brand: 'Nike',
    size: '10',
    condition: 'Lightly worn',
    category: 'Sneakers',
    cogs: 40,
    floor: 62,
    target: 78,
    platforms: ['ebay', 'mercari', 'grailed', 'depop'],
    likers: { mercari: 4, grailed: 5, depop: 2 },
  },
  {
    sku: 'ARC-ATOM-L-004',
    title: "Arc'teryx Atom LT Hoody, Men's L, Black",
    brand: "Arc'teryx",
    size: 'L',
    condition: 'Excellent used',
    category: 'Outerwear',
    cogs: 55,
    floor: 120,
    target: 165,
    platforms: ['ebay', 'poshmark', 'grailed'],
    likers: { poshmark: 11, grailed: 7 },
  },
  {
    sku: 'LUL-DEF-6-005',
    title: 'Lululemon Define Jacket Nulu, Size 6, Black',
    brand: 'Lululemon',
    size: '6',
    condition: 'Excellent used',
    category: 'Activewear',
    cogs: 12,
    floor: 48,
    target: 68,
    platforms: ['poshmark', 'mercari', 'depop'],
    likers: { mercari: 3, depop: 4 },
  },
  {
    sku: 'CAR-DET-XL-006',
    title: 'Carhartt Detroit Jacket J97, XL, Brown Duck, Blanket Lined',
    brand: 'Carhartt',
    size: 'XL',
    condition: 'Worn, great fade',
    category: 'Outerwear',
    cogs: 25,
    floor: 85,
    target: 120,
    platforms: ['ebay', 'depop', 'grailed', 'poshmark'],
    likers: { depop: 14, grailed: 6, poshmark: 5 },
  },
  {
    sku: 'TEE-NIR-L-007',
    title: 'Vintage 1990s Band Tee, Single Stitch, L',
    brand: 'Vintage',
    size: 'L',
    condition: 'Good vintage',
    category: 'T-shirts',
    cogs: 3,
    floor: 30,
    target: 48,
    platforms: ['ebay', 'depop', 'grailed'],
    likers: { depop: 8, grailed: 2 },
  },
  {
    sku: 'MAD-TOTE-008',
    title: 'Madewell Transport Tote, Leather, English Saddle',
    brand: 'Madewell',
    size: 'OS',
    condition: 'Excellent used',
    category: 'Bags',
    cogs: 18,
    floor: 60,
    target: 85,
    platforms: ['poshmark', 'mercari', 'ebay'],
    likers: { poshmark: 3, mercari: 2 },
  },
];

export async function seedDemo(engine: Engine, sim: SimMarket): Promise<void> {
  const savedLatency = sim.latencyMs;
  sim.latencyMs = [0, 0];
  try {
    for (const d of DEMO) {
      const item = engine.createItem({
        sku: d.sku,
        title: d.title,
        brand: d.brand,
        size: d.size,
        condition: d.condition,
        category: d.category,
        description: `${d.title}. Ships in 1 business day.`,
        cogsCents: d.cogs * 100,
        floorNetCents: d.floor * 100,
        targetNetCents: d.target * 100,
      });
      await engine.publish(item.id, d.platforms);
      for (const [p, n] of Object.entries(d.likers) as Array<[Platform, number]>) {
        const l = engine.store.listingFor(item.id, p);
        if (l) sim.addLikers(p, l.externalId, n);
      }
    }
    // The spec's worked example: a $40 eBay offer on the Patagonia fleece.
    const fleece = engine.store.itemBySku('PAT-BS-M-001')!;
    const ebay = engine.store.listingFor(fleece.id, 'ebay')!;
    sim.createOffer('ebay', ebay.externalId, 4000, 'denim_hunter12');
    // A lowball, to show the floor and counter suggestion.
    const tote = engine.store.itemBySku('MAD-TOTE-008')!;
    const posh = engine.store.listingFor(tote.id, 'poshmark')!;
    sim.createOffer('poshmark', posh.externalId, 4500, 'closet_queen7');
    // A strong offer on the jeans.
    const levis = engine.store.itemBySku('LEV-501-3232-002')!;
    const grailed = engine.store.listingFor(levis.id, 'grailed')!;
    sim.createOffer('grailed', grailed.externalId, 5200, 'indie_wave33');
  } finally {
    sim.latencyMs = savedLatency;
  }
}

export const DEMO_CSV = `sku,title,brand,size,condition,cogs,floor,target,platforms
DEMO-CSV-001,Ralph Lauren Cable Knit Sweater M Navy,Ralph Lauren,M,Excellent used,6,28,40,ebay|poshmark|mercari
DEMO-CSV-002,Doc Martens 1460 Boots UK 8 Black,Dr. Martens,UK 8,Good used,30,70,95,ebay|depop|grailed`;
