/**
 * squareSync.ts
 * All Square API fetching + DB persistence.
 * Called by the cron job and manual /api/sync/* endpoints.
 */
import { prisma } from './db';

// ── Low-level helpers ──────────────────────────────────────────────────────────

function squareBase(isSandbox: boolean) {
  return isSandbox
    ? 'https://connect.squareupsandbox.com'
    : 'https://connect.squareup.com';
}

function squareHeaders(token: string): Record<string, string> {
  return {
    Authorization:    `Bearer ${token}`,
    'Square-Version': '2024-12-18',
    'Content-Type':   'application/json',
  };
}

// ── Fetch functions (paginated) ────────────────────────────────────────────────

export async function fetchSquareLocations(token: string, isSandbox: boolean): Promise<any[]> {
  const res = await fetch(`${squareBase(isSandbox)}/v2/locations`, {
    headers: squareHeaders(token),
  });
  if (!res.ok) throw new Error(`Locations HTTP ${res.status}`);
  const data: any = await res.json();
  return data.locations ?? [];
}

export async function fetchSquareOrders(
  token:       string,
  isSandbox:   boolean,
  locationIds: string[]
): Promise<any[]> {
  const base = squareBase(isSandbox);
  const all:  any[] = [];
  let cursor: string | undefined;

  do {
    const body: any = {
      location_ids: locationIds,
      query: {
        filter: { state_filter: { states: ['COMPLETED', 'CANCELED'] } },
        sort:   { sort_field: 'CLOSED_AT', sort_order: 'DESC' },
      },
      limit: 500,
    };
    if (cursor) body.cursor = cursor;

    const res = await fetch(`${base}/v2/orders/search`, {
      method:  'POST',
      headers: squareHeaders(token),
      body:    JSON.stringify(body),
    });

    if (!res.ok) {
      console.error(`[Square] Orders HTTP ${res.status}:`, await res.text());
      break;
    }

    const data: any = await res.json();
    const batch = data.orders ?? [];
    all.push(...batch);
    cursor = data.cursor;

    console.log(`[Square] Orders fetched: ${all.length}${cursor ? ' (more…)' : ' ✓'}`);
  } while (cursor);

  return all;
}

export async function fetchSquareCustomers(token: string, isSandbox: boolean): Promise<any[]> {
  const base = squareBase(isSandbox);
  const all:  any[] = [];
  let cursor: string | undefined;

  do {
    const url = `${base}/v2/customers?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await fetch(url, { headers: squareHeaders(token) });

    if (!res.ok) {
      console.error(`[Square] Customers HTTP ${res.status}`);
      break;
    }

    const data: any = await res.json();
    all.push(...(data.customers ?? []));
    cursor = data.cursor;
  } while (cursor);

  console.log(`[Square] Customers fetched: ${all.length} ✓`);
  return all;
}

// ── DB upsert functions ────────────────────────────────────────────────────────

async function upsertLocations(merchantId: string, locations: any[]): Promise<number> {
  for (const loc of locations) {
    await prisma.squareLocation.upsert({
      where:  { merchantId_posLocId: { merchantId, posLocId: loc.id } },
      update: { name: loc.name, address: loc.address?.address_line_1 ?? null, status: loc.status },
      create: { merchantId, posLocId: loc.id, name: loc.name,
                address: loc.address?.address_line_1 ?? null, status: loc.status },
    });
  }
  return locations.length;
}

async function upsertOrders(merchantId: string, orders: any[]): Promise<number> {
  let saved = 0;
  for (const order of orders) {
    try {
      const totalMoney    = (order.total_money?.amount          ?? 0) / 100;
      const tipMoney      = (order.tip_money?.amount            ?? 0) / 100;
      const taxMoney      = (order.total_tax_money?.amount      ?? 0) / 100;
      const discountMoney = (order.total_discount_money?.amount ?? 0) / 100;

      const dbOrder = await prisma.order.upsert({
        where:  { merchantId_posOrderId: { merchantId, posOrderId: order.id } },
        update: { state: order.state, totalMoney, tipMoney, taxMoney, discountMoney,
                  posCustomerId: order.customer_id ?? null,
                  closedAt: order.closed_at ? new Date(order.closed_at) : null },
        create: { merchantId, posOrderId: order.id, locationId: order.location_id,
                  state: order.state, totalMoney, tipMoney, taxMoney, discountMoney,
                  posCustomerId: order.customer_id ?? null,
                  source: order.source?.name ?? null,
                  createdAtPos: new Date(order.created_at),
                  closedAt: order.closed_at ? new Date(order.closed_at) : null },
      });

      // Line items: delete-replace so re-syncing stays accurate
      if (Array.isArray(order.line_items) && order.line_items.length > 0) {
        await prisma.orderLineItem.deleteMany({ where: { orderId: dbOrder.id } });
        await prisma.orderLineItem.createMany({
          data: order.line_items.map((li: any) => ({
            orderId:       dbOrder.id,
            posItemId:     li.catalog_object_id   ?? null,
            name:          li.name                ?? '(item)',
            quantity:      parseFloat(li.quantity ?? '1'),
            basePriceMoney:(li.base_price_money?.amount ?? 0) / 100,
            totalMoney:    (li.total_money?.amount        ?? 0) / 100,
            variationName: li.variation_name      ?? null,
          })),
        });
      }
      saved++;
    } catch (err: any) {
      console.error(`[SYNC] Order ${order.id}: ${err.message}`);
    }
  }
  return saved;
}

async function upsertCustomers(merchantId: string, customers: any[]): Promise<number> {
  let saved = 0;
  for (const c of customers) {
    try {
      await prisma.customer.upsert({
        where:  { merchantId_posCustomerId: { merchantId, posCustomerId: c.id } },
        update: { givenName: c.given_name ?? null, familyName: c.family_name ?? null,
                  emailAddress: c.email_address ?? null, phoneNumber: c.phone_number ?? null,
                  referenceId: c.reference_id ?? null, note: c.note ?? null,
                  lastSeen: c.updated_at ? new Date(c.updated_at) : null },
        create: { merchantId, posCustomerId: c.id,
                  givenName: c.given_name ?? null, familyName: c.family_name ?? null,
                  emailAddress: c.email_address ?? null, phoneNumber: c.phone_number ?? null,
                  referenceId: c.reference_id ?? null, note: c.note ?? null,
                  createdAtPos: new Date(c.created_at),
                  lastSeen: c.updated_at ? new Date(c.updated_at) : null },
      });
      saved++;
    } catch (err: any) {
      console.error(`[SYNC] Customer ${c.id}: ${err.message}`);
    }
  }
  return saved;
}

/** Roll up totalSpent + visitCount on Customer from completed Orders */
async function rollupCustomerStats(merchantId: string): Promise<void> {
  const stats = await prisma.order.groupBy({
    by:    ['posCustomerId'],
    where: { merchantId, state: 'COMPLETED', posCustomerId: { not: null } },
    _sum:   { totalMoney: true },
    _count: { id: true },
  });

  for (const row of stats) {
    if (!row.posCustomerId) continue;
    await prisma.customer.updateMany({
      where: { merchantId, posCustomerId: row.posCustomerId },
      data:  { totalSpent: row._sum.totalMoney ?? 0, visitCount: row._count.id ?? 0 },
    }).catch(() => {});   // customer may not be synced yet — non-fatal
  }
}

// ── Orchestrated full sync ─────────────────────────────────────────────────────

export interface SyncResult {
  locations:  number;
  orders:     number;
  customers:  number;
  durationMs: number;
}

/**
 * runFullSync — fetches everything from Square and persists to DB.
 * Creates a SyncJob record for observability.
 */
export async function runFullSync(merchantId: string): Promise<SyncResult> {
  const t0  = Date.now();
  const cred = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });
  if (!cred || cred.provider !== 'Square') throw new Error('No Square credential saved');

  const job = await prisma.syncJob.create({
    data: { merchantId, type: 'full', status: 'running' },
  });

  try {
    // 1. Locations
    const rawLocs    = await fetchSquareLocations(cred.accessToken, cred.isSandbox);
    const locsSaved  = await upsertLocations(merchantId, rawLocs);
    const locIds     = rawLocs.map((l: any) => l.id);

    // 2. Orders — all available history, all locations
    const rawOrders  = locIds.length
      ? await fetchSquareOrders(cred.accessToken, cred.isSandbox, locIds)
      : [];
    const ordSaved   = await upsertOrders(merchantId, rawOrders);

    // 3. Customers
    const rawCusts   = await fetchSquareCustomers(cred.accessToken, cred.isSandbox);
    const custSaved  = await upsertCustomers(merchantId, rawCusts);

    // 4. Roll up spend stats onto Customer records
    await rollupCustomerStats(merchantId);

    const result: SyncResult = {
      locations:  locsSaved,
      orders:     ordSaved,
      customers:  custSaved,
      durationMs: Date.now() - t0,
    };

    await prisma.syncJob.update({
      where: { id: job.id },
      data:  { status: 'success', recordCount: ordSaved + custSaved, completedAt: new Date() },
    });

    console.log(`[SYNC] Full sync done in ${result.durationMs}ms:`, result);
    return result;
  } catch (err: any) {
    await prisma.syncJob.update({
      where: { id: job.id },
      data:  { status: 'error', errorMsg: err.message, completedAt: new Date() },
    });
    throw err;
  }
}
