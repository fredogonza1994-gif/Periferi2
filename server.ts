import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
//import { getAggregateData, getMenuGroupBenchmarking, BASE_PRODUCTS, MENU_COMBINATIONS, MOCK_CUSTOMERS, SALES_RECORDS } from './src/data';
import { prisma } from './src/db';

// Setup Express
const app = express();
const PORT = 3000;

// Middleware for parsing JSON requests
app.use(express.json());

// Initialize Gemini SDK with telemetry header
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});





// The Time Machine: Dynamically calculate analytics based on Calendar dates
app.get('/api/analytics/timeframe', async (req, res) => {
  try {
    const { start, end } = req.query;

    // 1. Build the Calendar Filter using Prisma's "gte" (Greater Than) and "lte" (Less Than)
    let dateFilter: any = {};
    if (start && end) {
      dateFilter = {
        createdAtPos: {
          gte: new Date(start as string), // Start of the calendar selection
          lte: new Date(end as string),   // End of the calendar selection
        }
      };
    }

    // 2. Fetch ONLY the receipts that fall perfectly inside that timeframe
    const timelineOrders = await prisma.order.findMany({
      where: { merchantId: 'default', ...dateFilter },
      include: { lineItems: true } // Bring the burgers and fries with it!
    });

    // 3. Fetch the Catalog (so we know how much things cost to calculate profit)
    const catalog = await prisma.menuItem.findMany({ where: { merchantId: 'default' } });
    const costMap = new Map(catalog.map(item => [item.posItemId, item.cost]));

    // 4. Calculate everything on the fly!
    let totalRevenue = 0;
    let totalProfit = 0;
    const uniqueCustomers = new Set();
    const itemTally: Record<string, { name: string; sold: number; revenue: number }> = {};

    for (const order of timelineOrders) {
      totalRevenue += order.totalMoney;
      if (order.posCustomerId) uniqueCustomers.add(order.posCustomerId); // Count unique guests

      // Tally up the line items inside this specific receipt
      for (const li of order.lineItems) {
        const itemId = li.posItemId || 'custom';
        if (!itemTally[itemId]) {
          itemTally[itemId] = { name: li.name, sold: 0, revenue: 0 };
        }
        itemTally[itemId].sold += li.quantity;
        itemTally[itemId].revenue += li.totalMoney;
        
        // Calculate Profit dynamically: (Money made) - (Cost * Quantity)
        const cost = costMap.get(itemId) || 0;
        totalProfit += (li.totalMoney - (cost * li.quantity));
      }
    }

    // Sort items to find the Top 5 Sellers for this specific timeframe
    const topItems = Object.values(itemTally)
      .sort((a, b) => b.sold - a.sold)
      .slice(0, 5);

    // 5. Send the dynamic math back to the dashboard
    return res.json({
      success: true,
      timeframe: { start, end },
      metrics: {
        revenue: totalRevenue,
        profit: parseFloat(totalProfit.toFixed(2)),
        orders: timelineOrders.length,
        guests: uniqueCustomers.size,
        averageTicket: timelineOrders.length > 0 ? (totalRevenue / timelineOrders.length) : 0
      },
      topItems
    });

  } catch (err: any) {
    console.error('Timeframe Analytics Error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});










// ── Helper: parse Square catalog objects into our product format ──────────────
// Used by both /api/sync/menu (saves to DB) and /api/analytics (live fallback)
function parseSquareItems(items: any[]): any[] {
  const categoryPics: Record<string, string> = {
    'burger':   'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=350&auto=format&fit=crop&q=80',
    'beverage': 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?w=350&auto=format&fit=crop&q=80',
    'coffee':   'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=350&auto=format&fit=crop&q=80',
    'appetizer':'https://images.unsplash.com/photo-1541014741259-df549fa3327e?w=350&auto=format&fit=crop&q=80',
    'dessert':  'https://images.unsplash.com/photo-1551024601-bec78aea704b?w=350&auto=format&fit=crop&q=80',
    'salad':    'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=350&auto=format&fit=crop&q=80',
    'main':     'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?w=350&auto=format&fit=crop&q=80',
    'pasta':    'https://images.unsplash.com/photo-1574894709920-11b28e7367e3?w=350&auto=format&fit=crop&q=80',
    'pizza':    'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=350&auto=format&fit=crop&q=80',
  };
  const defaultPic = 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=350&auto=format&fit=crop&q=80';

  // const buildProduct = (id: string, name: string, price: number) => {
  //   const cost   = parseFloat((price * 0.3).toFixed(2));
  //   let sumChar  = 0;
  //   for (let i = 0; i < name.length; i++) sumChar += name.charCodeAt(i);
  //   const orders = 15 + (sumChar % 95);
  //   const lower  = name.toLowerCase();

  const buildProduct = (id: string, name: string, price: number) => {
    const cost   = 0; 
    const orders = 0; 
    const lower  = name.toLowerCase();

    let imageUrl = defaultPic;
    for (const [key, pic] of Object.entries(categoryPics)) {
      if (lower.includes(key)) { imageUrl = pic; break; }
    }

    let menuGroup = 'Beverages';
    if (lower.match(/burger|sandwich|steak|ribs|chicken|pizza|pasta/)) menuGroup = 'Main Dishes';
    else if (lower.match(/salad|soup|fr(y|ies)|wing|bruschetta/))      menuGroup = 'Starters';
    else if (lower.match(/doughnut|waffle|cake|pie|ice|pancake/))       menuGroup = 'Breakfast';

    const category = orders > 50
      ? (price > 12 ? 'STAR' : 'PLOWHORSE')
      : (price > 12 ? 'PUZZLE' : 'DOG');

    return {
      id, name, price, cost, orders, category, imageUrl, menuGroup,
      margin:      parseFloat(((price - cost) / price).toFixed(2)),
      totalProfit: parseFloat(((price - cost) * orders).toFixed(2)),
      revenue:     parseFloat((price * orders).toFixed(2)),
    };
  };

  const products: any[] = [];
  for (const obj of items) {
    if (obj.type !== 'ITEM' || !obj.item_data) continue;
    const { name, variations = [], price_money } = obj.item_data;

    if (variations.length === 0) {
      // Item with no variations — use item-level price if available
      const price = price_money?.amount ? price_money.amount / 100 : 10.00;
      products.push(buildProduct(obj.id, name, price));
    } else {
      for (const variant of variations) {
        if (!variant.item_variation_data) continue;
        const vd    = variant.item_variation_data;
        const price = vd.price_money?.amount ? vd.price_money.amount / 100 : (price_money?.amount ? price_money.amount / 100 : 10.00);
        const label = variations.length > 1 ? `${name} (${vd.name || 'Regular'})` : name;
        products.push(buildProduct(variant.id || obj.id, label, price));
      }
    }
  }
  return products;
}

// ── Helper: fetch ALL pages of Square catalog (handles pagination) ────────────
async function fetchSquareCatalog(token: string, isSandbox: boolean): Promise<any[]> {
  const base = isSandbox
    ? 'https://connect.squareupsandbox.com'
    : 'https://connect.squareup.com';

  const allItems: any[] = [];
  let cursor: string | undefined;

  do {
    const url = `${base}/v2/catalog/list?types=ITEM${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res  = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}`, 'Square-Version': '2024-12-18' },
    });
    if (!res.ok) break;
    const data: any = await res.json();
    allItems.push(...(data.objects || []));
    cursor = data.cursor;         // undefined when last page
  } while (cursor);

  console.log(`[Square] Catalog fetched: ${allItems.length} raw objects (with pagination)`);
  return allItems;
}
// ─────────────────────────────────────────────────────────────────────────────

// Mock POS Provider Authorization Screen Endpoint
app.get('/api/auth/provider-mock', (req, res) => {
  const provider = (req.query.provider as string) || 'Toast';
  
  // Choose branding colors and details
  let primaryColor = '#FF5500'; // Toast Orange
  let logoBg = 'bg-orange-600';
  let providerName = 'Toast POS';
  let tagline = 'Toast Restaurant Management Platform';
  let placeholderEmail = 'merchant@periferi.co';
  let mockMerchantId = 'T-8429-POS';
  let mockSecret = 'toast_sec_os_' + Math.random().toString(36).substring(2, 12).toLowerCase();

  if (provider === 'Square') {
    primaryColor = '#00050A'; // Square Sleek Black
    logoBg = 'bg-black';
    providerName = 'Square';
    tagline = 'Square Developer Dashboard & Merchant Platform';
    placeholderEmail = 'owner@periferi.co';
    mockMerchantId = 'SQ-MERCH-8419';
    mockSecret = 'sq_sig_sec_' + Math.random().toString(36).substring(2, 12).toLowerCase();
  } else if (provider === 'Clover') {
    primaryColor = '#00A859'; // Clover Green
    logoBg = 'bg-[#00A859]';
    providerName = 'Clover';
    tagline = 'Clover Merchant Dashboard & Portal';
    placeholderEmail = 'admin@periferi.co';
    mockMerchantId = 'CLV-MID-129480';
    mockSecret = 'clv_app_secret_' + Math.random().toString(36).substring(2, 12).toLowerCase();
  }

  let formContent = '';
  if (provider === 'Square') {
    formContent = `
          <!-- Permission Authorization Form -->
          <form onsubmit="handleAuthorize(event)" class="p-8 space-y-6">
            <!-- Alert Banner -->
            <div class="p-4 bg-emerald-50/70 border border-emerald-100 rounded-2xl flex items-start gap-3">
              <svg class="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
              </svg>
              <div>
                <h4 class="text-xs font-bold text-emerald-800 uppercase tracking-wider">Live API Sync Verification</h4>
                <p class="text-[11px] text-slate-500 font-medium mt-0.5">PERIFERI.CO will download and map active catalog items directly from your live Square merchant account. Mock catalogs are bypassed.</p>
              </div>
            </div>

            <!-- Error Banner -->
            <div id="error-banner" class="hidden p-4 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium rounded-2xl flex items-start gap-2.5">
              <svg class="w-3 h-3 text-rose-500 shrink-0 mt-1" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <span id="error-message"></span>
            </div>

            <div class="space-y-4">
              <div>
                <label class="block text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 font-mono">Square Personal Access Token</label>
                <input 
                  type="password" 
                  id="square-token"
                  placeholder="EAAA..." 
                  required
                  class="w-full text-xs font-mono bg-slate-50 border border-slate-250 focus:border-brand focus:ring-1 focus:ring-brand rounded-xl px-4 py-3 focus:outline-none transition-all text-slate-800 font-semibold shadow-inner"
                />
                <span class="block text-[10px] text-slate-400 font-semibold mt-1">Please enter your real live Personal Access Token starting with "EAAA". Blank or mock credentials are not allowed.</span>
              </div>
            </div>

            <!-- Requested Scopes -->
            <div class="p-4 bg-slate-50 border border-slate-100 rounded-2xl">
              <span class="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2 font-mono">Verified Permission Scope</span>
              <ul class="space-y-1.5">
                <li class="flex items-center gap-2 text-xs font-semibold text-slate-600">
                  <svg class="w-4 h-4 text-emerald-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                  Read active menus & item catalog variations
                </li>
              </ul>
            </div>

            <!-- Action buttons -->
            <div class="flex flex-col gap-2 pt-1">
              <button 
                type="submit" 
                id="submit-auth-btn"
                class="w-full bg-brand hover:brightness-110 text-white font-extrabold uppercase tracking-wider py-3.5 px-6 rounded-xl transition duration-300 shadow-md flex items-center justify-center gap-2 text-xs cursor-pointer"
              >
                Connect Live Square Account
              </button>
              <button 
                type="button" 
                onclick="window.close()" 
                class="w-full bg-transparent hover:bg-slate-100 text-slate-400 hover:text-slate-600 font-bold uppercase tracking-wider py-2 rounded-xl transition text-[11px] cursor-pointer"
              >
                Cancel Setup
              </button>
            </div>
          </form>
    `;
  } else {
    formContent = `
          <!-- Option not available message -->
          <div class="p-8 space-y-6">
            <div class="p-5 bg-amber-50/70 border border-amber-100 rounded-2xl flex items-start gap-3">
              <svg class="w-6 h-6 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div>
                <h4 class="text-sm font-bold text-amber-800 uppercase tracking-wider">Live Connecting Restricted</h4>
                <p class="text-xs text-slate-600 font-medium mt-1 leading-relaxed">
                  Real-time synchronization for <strong>${providerName}</strong> is enterprise locked and requires corporate OAuth configurations and client certificates in this deployment.
                </p>
                <p class="text-[11px] text-slate-500 font-semibold mt-2.5">
                  Only <strong>Square Personal Access Tokens</strong> are supported for instant self-service verified live connection.
                </p>
              </div>
            </div>

            <p class="text-slate-400 text-[11px] font-semibold leading-normal text-center bg-slate-50 border border-slate-100 rounded-xl p-3.5">
              To connect your real POS, please close this window and choose <strong class="text-slate-700">Square</strong> to paste your Personal Access Token.
            </p>

            <div class="flex flex-col gap-2 pt-1">
              <button 
                type="button" 
                onclick="window.close()" 
                class="w-full bg-[#1e293b] text-white font-extrabold uppercase tracking-wider py-3 px-6 rounded-xl transition duration-300 shadow-md text-xs cursor-pointer hover:bg-slate-800 text-center"
              >
                Return to Dashboard
              </button>
            </div>
          </div>
    `;
  }

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Connect with ${providerName}</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <link rel="preconnect" href="https://fonts.googleapis.com">
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
      <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet">
      <style>
        body {
          font-family: 'Inter', sans-serif;
        }
      </style>
      <script>
        tailwind.config = {
          theme: {
            extend: {
              colors: {
                brand: '${primaryColor}',
              }
            }
          }
        }
      </script>
    </head>
    <body class="bg-[#F8FAFC] min-h-screen flex flex-col justify-between">
      <div class="flex-grow flex items-center justify-center p-4">
        <div class="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden animate-fade-in transition-all">
          
          <!-- Branded Top Header Banner -->
          <div class="p-8 text-center border-b border-slate-100 flex flex-col items-center gap-3 bg-gradient-to-b from-slate-50 to-white">
            <div class="w-16 h-16 rounded-2xl ${logoBg} text-white flex items-center justify-center shadow-md font-black text-2xl uppercase tracking-tighter">
              ${providerName[0]}
            </div>
            <div>
              <h2 class="text-xl font-extrabold text-slate-800 tracking-tight">Connect with ${providerName}</h2>
              <p class="text-xs font-semibold text-slate-400 mt-0.5">${tagline}</p>
            </div>
          </div>

          ${formContent}

        </div>
      </div>

      <!-- Footer Branding in popup -->
      <footer class="p-6 border-t border-slate-100 text-center bg-slate-50 text-slate-400 text-xs font-semibold flex items-center justify-center gap-2 select-none">
        <svg class="w-4 h-4 text-slate-300" viewBox="0 0 44 44" fill="none">
          <circle cx="22" cy="22" r="20" stroke="currentColor" stroke-width="4"/>
          <path d="M12 22C12 16.48 16.48 12 22 12C27.52 12 32 16.48 32 22V32H22C16.48 32 12 27.52 12 22Z" fill="currentColor"/>
        </svg>
        <span>Secure connection proxy powered by PERIFERI.CO</span>
      </footer>

      <script>
        async function handleAuthorize(e) {
          e.preventDefault();
          
          const submitBtn = document.getElementById('submit-auth-btn');
          const errorBanner = document.getElementById('error-banner');
          const errorMessage = document.getElementById('error-message');
          
          if (errorBanner) errorBanner.classList.add('hidden');
          
          const sqTokenInput = document.getElementById('square-token');
          const token = sqTokenInput ? sqTokenInput.value.trim() : '';
          
          if (!token) {
            if (errorMessage) errorMessage.textContent = 'A Square Personal Access Token is required to connect to a live account.';
            if (errorBanner) errorBanner.classList.remove('hidden');
            return;
          }
          
          // Disable submit button and show loading state
          const originalText = submitBtn.innerHTML;
          submitBtn.disabled = true;
          submitBtn.innerHTML = \`
            <svg class="animate-spin h-3.5 w-3.5 text-white shrink-0 mr-1.5" fill="none" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            Verifying Live Square API...
  \`;
          
          try {
            const res = await fetch('/api/auth/verify-token', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                provider: '${provider}',
                token: token
              })
            });
            
            const data = await res.json();
            
            if (data.success) {
              if (window.opener) {
                window.opener.postMessage({
                  type: 'OAUTH_AUTH_SUCCESS',
                  provider: '${provider}',
                  merchantId: data.merchantId,
                  accessToken: data.token,
                  clientSecret: '${mockSecret}'
                }, '*');
                
                // Show successful verification screen
                document.body.innerHTML = \`
                  <div class="min-h-screen flex flex-col justify-center items-center p-6 bg-[#F8FAFC]">
                    <div class="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-xl p-8 text-center space-y-6 flex flex-col items-center">
                      <div class="w-16 h-16 rounded-full bg-emerald-50 border-4 border-emerald-500/20 text-emerald-550 flex items-center justify-center shadow-inner">
                        <svg class="w-8 h-8 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
                          <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      </div>
                      <div>
                        <h3 class="text-xl font-extrabold text-slate-800">Connection Verified!</h3>
                        <p class="text-xs font-semibold text-slate-400 mt-1 font-sans">Square Personal Access Token is active. Loading live catalogs.</p>
                      </div>
                      <div class="p-4 bg-slate-50 border border-slate-100 rounded-2xl w-full text-left space-y-2">
                        <div class="flex justify-between items-center text-xs font-semibold font-mono">
                          <span class="text-slate-400">MERCHANT ID:</span>
                          <span class="text-slate-800">\${data.merchantId}</span>
                        </div>
                        <div class="flex justify-between items-center text-xs font-semibold font-mono">
                          <span class="text-slate-400">CONNECTION:</span>
                          <span class="text-emerald-600 font-bold">LIVE ONLINE</span>
                        </div>
                      </div>
                      <p class="text-[11px] text-slate-400 font-medium font-sans">This transaction page will close automatically in a moment.</p>
                    </div>
                  </div>
                \`;
                
                setTimeout(() => {
                  window.close();
                }, 1800);
              } else {
                alert('Parent window not found. Please allow popups and try again.');
                window.close();
              }
            } else {
              if (errorMessage) errorMessage.textContent = data.error || 'Verification failed. Please check your token.';
              if (errorBanner) errorBanner.classList.remove('hidden');
              submitBtn.disabled = false;
              submitBtn.innerHTML = originalText;
            }
          } catch (err) {
            if (errorMessage) errorMessage.textContent = 'Network error. Could not verify token with Square API.';
            if (errorBanner) errorBanner.classList.remove('hidden');
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalText;
          }
        }
      </script>
    </body>
    </html>
  `);
});

// Endpoint to verify tokens in backend to prevent false successful connections
app.post('/api/auth/verify-token', async (req, res) => {
  try {
    const { provider, token } = req.body;
    if (!token || token.trim() === '') {
      return res.status(400).json({ success: false, error: 'A Personal Access Token is required to connect to your live POS account.' });
    }

    if (provider === 'Square') {
      const cleanToken = token.trim();
      // Square Access Tokens start with EAAA or sq_ (in sandbox it might start with sandbox-)
      if (!cleanToken.startsWith('EAAA') && !cleanToken.startsWith('sq_') && !cleanToken.startsWith('sandbox-')) {
        return res.status(400).json({ success: false, error: 'Authorization rejected: Square access tokens must start with "EAAA" (production) or "sandbox-" (sandbox). Please enter a valid token.' });
      }

      // Check with Square's API
      try {
        let isSandbox = cleanToken.startsWith('sandbox-');
        let sqUrl = isSandbox 
          ? 'https://connect.squareupsandbox.com/v2/catalog/list?types=ITEM'
          : 'https://connect.squareup.com/v2/catalog/list?types=ITEM';

        let response = await fetch(sqUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${cleanToken}`,
            'Square-Version': '2024-12-18',
            'Content-Type': 'application/json'
          }
        });

        // Auto-detect and fallback: if unauthorized but starts with EAAA, it might be a Sandbox token that starts with EAAA
        if (!response.ok && response.status === 401) {
          const altSandbox = !isSandbox;
          const altSqUrl = altSandbox 
            ? 'https://connect.squareupsandbox.com/v2/catalog/list?types=ITEM'
            : 'https://connect.squareup.com/v2/catalog/list?types=ITEM';

          const altResponse = await fetch(altSqUrl, {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${cleanToken}`,
              'Square-Version': '2024-12-18',
              'Content-Type': 'application/json'
            }
          });

          if (altResponse.ok) {
            response = altResponse;
            isSandbox = altSandbox;
          }
        }

        if (response.ok) {
          const prefix = isSandbox ? 'SQ-SANDBOX-' : 'SQ-LIVE-';
          const merchantId = prefix + (cleanToken.length > 20 ? cleanToken.substring(5, 12).toUpperCase() : 'STORE');

          // ── DB: persist the credential so the user stays connected across reloads ──
          try {
            await prisma.merchant.upsert({
              where:  { id: 'default' },
              update: {},
              create: { id: 'default' },
            });
            await prisma.posCredential.upsert({
              where:  { merchantId: 'default' },
              update: { provider: 'Square', accessToken: cleanToken, merchantPosId: merchantId, isSandbox },
              create: { merchantId: 'default', provider: 'Square', accessToken: cleanToken, merchantPosId: merchantId, isSandbox },
            });
            console.log(`[DB] Square credential saved — ${merchantId}`);
          } catch (dbErr: any) {
            // Non-fatal: auth still succeeds even if DB write fails
            console.error('[DB] Could not save credential:', dbErr.message);
          }
          // ─────────────────────────────────────────────────────────────────────────

          return res.json({ success: true, merchantId, token: cleanToken });
        } else {
          let errorMsg = 'Failed to fetch catalog. Please verify your Square Token.';
          try {
            const errData = await response.json();
            if (errData && errData.errors && errData.errors[0]) {
              errorMsg = errData.errors[0].detail || errData.errors[0].message || errorMsg;
            }
          } catch (_) {
            const rawText = await response.text();
            if (rawText) errorMsg = rawText.substring(0, 100);
          }
          return res.status(400).json({ success: false, error: `Square API error: ${errorMsg}` });
        }
      } catch (sqErr: any) {
        return res.status(500).json({ success: false, error: `Could not connect to Square API: ${sqErr.message}` });
      }
    } else {
      return res.status(400).json({ 
        success: false, 
        error: `${provider} live connection with credentials verification is currently unavailable. Live API feeds require corporate OAuth setups. Please connect a Square account instead.` 
      });
    }
  } catch (err: any) {
    return res.status(500).json({ success: false, error: `System Error: ${err.message}` });
  }
});

// Check if a POS account is already connected (called on page load)
app.get('/api/auth/status', async (req, res) => {
  try {
    const cred = await prisma.posCredential.findFirst({
      orderBy: { connectedAt: 'desc' },
    });
    if (!cred) {
      return res.json({ connected: false });
    }
    return res.json({
      connected:    true,
      provider:     cred.provider,
      merchantId:   cred.merchantPosId,
      isSandbox:    cred.isSandbox,
      connectedAt:  cred.connectedAt,
    });
  } catch (err: any) {
    return res.status(500).json({ connected: false, error: err.message });
  }
});

// Remove saved POS credentials (disconnect button)
app.delete('/api/auth/disconnect', async (req, res) => {
  try {
    await prisma.posCredential.deleteMany({});
    await prisma.merchant.deleteMany({});
    return res.json({ success: true, message: 'Disconnected successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// DEBUG: see exactly what Square returns for this account (remove in production)
app.get('/api/sync/debug', async (req, res) => {
  try {
    const cred = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });
    if (!cred) return res.status(400).json({ error: 'No POS connected.' });

    const results: any = { token_prefix: cred.accessToken.substring(0, 12) + '...', isSandbox: cred.isSandbox, attempts: [] };

    for (const sandbox of [cred.isSandbox, !cred.isSandbox]) {
      const base = sandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
      
      // Try without type filter first to see ALL objects
      const urlAll  = `${base}/v2/catalog/list`;
      const urlItem = `${base}/v2/catalog/list?types=ITEM`;

      const [rAll, rItem] = await Promise.all([
        fetch(urlAll,  { headers: { 'Authorization': `Bearer ${cred.accessToken}`, 'Square-Version': '2024-12-18' } }),
        fetch(urlItem, { headers: { 'Authorization': `Bearer ${cred.accessToken}`, 'Square-Version': '2024-12-18' } }),
      ]);

      const dAll  = rAll.ok  ? await rAll.json()  : { error: `HTTP ${rAll.status}`  };
      const dItem = rItem.ok ? await rItem.json() : { error: `HTTP ${rItem.status}` };

      results.attempts.push({
        environment:    sandbox ? 'SANDBOX' : 'LIVE',
        all_objects:    { status: rAll.status,  count: dAll.objects?.length ?? 0,  types: [...new Set((dAll.objects || []).map((o: any) => o.type))] },
        item_objects:   { status: rItem.status, count: dItem.objects?.length ?? 0 },
        sample:         (dAll.objects || []).slice(0, 2),
      });
    }

    return res.json(results);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Fetch Square catalog → save every item to DB (call once, analytics reads from DB)
app.post('/api/sync/menu', async (req, res) => {
  try {
    const cred = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });
    if (!cred) return res.status(400).json({ success: false, error: 'No POS connected.' });
    if (cred.provider !== 'Square') return res.status(400).json({ success: false, error: `${cred.provider} sync not available yet.` });

    let isSandbox = cred.isSandbox;

    // Try primary environment first, auto-fallback if 401
    let items = await fetchSquareCatalog(cred.accessToken, isSandbox);
    if (items.length === 0) {
      // Try the other environment in case sandbox flag is wrong
      const altItems = await fetchSquareCatalog(cred.accessToken, !isSandbox);
      if (altItems.length > 0) { items = altItems; isSandbox = !isSandbox; }
    }

    const products = parseSquareItems(items);
    if (products.length === 0) return res.json({ success: true, synced: 0, message: 'No items found in your Square catalog.' });

    // Upsert every item so re-syncing updates prices without creating duplicates
    for (const p of products) {
      await prisma.menuItem.upsert({
        where:  { merchantId_posItemId: { merchantId: 'default', posItemId: p.id } },
        update: { name: p.name, price: p.price, cost: p.cost, orders: p.orders,
                  menuGroup: p.menuGroup, category: p.category, imageUrl: p.imageUrl,
                  revenue: p.revenue, totalProfit: p.totalProfit, margin: p.margin },
        create: { merchantId: 'default', posItemId: p.id,
                  name: p.name, price: p.price, cost: p.cost, orders: p.orders,
                  menuGroup: p.menuGroup, category: p.category, imageUrl: p.imageUrl,
                  revenue: p.revenue, totalProfit: p.totalProfit, margin: p.margin },
      });
    }
    console.log(`[SYNC] ${products.length} Square items saved to DB`);
    return res.json({ success: true, synced: products.length, provider: 'Square' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});





// Fetch Square Orders → Save Receipts → Update Lifetime Buckets
app.post('/api/sync/orders', async (req, res) => {
  try {
    const cred = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });
    if (!cred) return res.status(400).json({ success: false, error: 'No POS connected.' });
    if (cred.provider !== 'Square') return res.status(400).json({ success: false, error: 'Only Square supported currently.' });

    const base = cred.isSandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
    const headers = {
      'Authorization': `Bearer ${cred.accessToken}`,
      'Square-Version': '2024-12-18',
      'Content-Type': 'application/json'
    };

    // 1. Fetch Locations
    const locRes = await fetch(`${base}/v2/locations`, { headers });
    if (!locRes.ok) throw new Error('Could not fetch Square locations');
    const locData: any = await locRes.json();
    const locationIds = (locData.locations || []).map((l: any) => l.id);

    if (locationIds.length === 0) return res.json({ success: false, error: 'No locations found in Square.' });

    let cursor: string | undefined;
    const itemAggregates: Record<string, { orders: number; revenue: number; isCustom: boolean; name: string }> = {};
    const customerAggregates: Record<string, { visits: number; spent: number }> = {};
    
    let totalOrdersFetched = 0;
    
    do {
      const body: any = { location_ids: locationIds };
      if (cursor) body.cursor = cursor;
      
      const ordRes = await fetch(`${base}/v2/orders/search`, { method: 'POST', headers, body: JSON.stringify(body) });
      if (!ordRes.ok) break;
      const ordData: any = await ordRes.json();
      
      const orders = ordData.orders || [];
      totalOrdersFetched += orders.length;
      console.log(`\n[ORDERS API] Fetched a batch of ${orders.length} orders from Square`);
      
      for (const order of orders) {
        // --- 1. TALLY LIFETIME CUSTOMER STATS ---
        const orderTotal = order.total_money?.amount ? order.total_money.amount / 100 : 0;
        if (order.customer_id) {
          if (!customerAggregates[order.customer_id]) {
            customerAggregates[order.customer_id] = { visits: 0, spent: 0 };
          }
          customerAggregates[order.customer_id].visits += 1;
          customerAggregates[order.customer_id].spent += orderTotal;
        }

        // --- 2. SAVE THE EXACT RECEIPT (THE TIME MACHINE) ---
        const dbOrder = await prisma.order.upsert({
          where: { merchantId_posOrderId: { merchantId: 'default', posOrderId: order.id } },
          update: {
            state: order.state || 'COMPLETED',
            totalMoney: orderTotal,
            closedAt: order.closed_at ? new Date(order.closed_at) : null,
          },
          create: {
            merchantId: 'default',
            posOrderId: order.id,
            locationId: order.location_id || 'unknown',
            state: order.state || 'COMPLETED',
            totalMoney: orderTotal,
            tipMoney: order.return_amounts?.tip_money?.amount ? order.return_amounts.tip_money.amount / 100 : 0,
            taxMoney: order.total_tax_money?.amount ? order.total_tax_money.amount / 100 : 0,
            discountMoney: order.total_discount_money?.amount ? order.total_discount_money.amount / 100 : 0,
            posCustomerId: order.customer_id || null,
            source: order.source?.name || null,
            createdAtPos: new Date(order.created_at || new Date()),
            closedAt: order.closed_at ? new Date(order.closed_at) : null,
          }
        });

        // Clear old line items and save the exact items sold on this specific receipt
        await prisma.orderLineItem.deleteMany({ where: { orderId: dbOrder.id } });
        const lineItemsToInsert = (order.line_items || []).map((li: any) => {
          
          // --- 3. TALLY LIFETIME MENU ITEM STATS ---
          let catalogId = li.catalog_object_id || 'custom-unknown';
          let isCustom = !li.catalog_object_id;
          let itemName = li.name || 'Unknown Item';
          const qty = parseInt(li.quantity || '1', 10);
          const amount = li.total_money?.amount ? li.total_money.amount / 100 : 0;
          
          if (!itemAggregates[catalogId]) itemAggregates[catalogId] = { orders: 0, revenue: 0, isCustom, name: itemName };
          itemAggregates[catalogId].orders += qty;
          itemAggregates[catalogId].revenue += amount;

          // Return formatted line item for the database
          return {
            orderId: dbOrder.id,
            posItemId: li.catalog_object_id || null,
            name: itemName,
            quantity: parseFloat(li.quantity || '1'),
            basePriceMoney: li.base_price_money?.amount ? li.base_price_money.amount / 100 : 0,
            totalMoney: amount,
            variationName: li.variation_name || null
          };
        });

        if (lineItemsToInsert.length > 0) {
          await prisma.orderLineItem.createMany({ data: lineItemsToInsert });
        }
      }
      cursor = ordData.cursor; 
    } while (cursor);

    console.log(`[ORDERS API] Saved ${totalOrdersFetched} specific receipts to the timeline.`);

    // --- 4. UPDATE MENU ITEMS IN DB ---
    let updatedItemsCount = 0;
    for (const [posItemId, stats] of Object.entries(itemAggregates)) {
      if (stats.isCustom) {
        await prisma.menuItem.upsert({
          where: { merchantId_posItemId: { merchantId: 'default', posItemId } },
          update: { orders: stats.orders, revenue: parseFloat(stats.revenue.toFixed(2)), totalProfit: parseFloat(stats.revenue.toFixed(2)) },
          create: {
            merchantId: 'default', posItemId, name: 'Unknown Item (Custom Amount)', price: 0, cost: 0, 
            orders: stats.orders, menuGroup: 'Uncategorized', category: 'DOG', imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=350&auto=format&fit=crop&q=80',
            revenue: parseFloat(stats.revenue.toFixed(2)), totalProfit: parseFloat(stats.revenue.toFixed(2)), margin: 1.0
          }
        });
        updatedItemsCount++;
      } else {
        const item = await prisma.menuItem.findUnique({ where: { merchantId_posItemId: { merchantId: 'default', posItemId } } });
        if (item) {
          await prisma.menuItem.update({
            where: { merchantId_posItemId: { merchantId: 'default', posItemId } },
            data: { orders: stats.orders, revenue: parseFloat(stats.revenue.toFixed(2)), totalProfit: parseFloat((stats.orders * (item.price - item.cost)).toFixed(2)) }
          });
          updatedItemsCount++;
        }
      }
    }

    // --- 5. UPDATE CUSTOMERS IN DB ---
    let updatedCustomersCount = 0;
    for (const [posCustomerId, stats] of Object.entries(customerAggregates)) {
       const res = await prisma.customer.updateMany({
         where: { merchantId: 'default', posCustomerId: posCustomerId },
         data: { visitCount: stats.visits, totalSpent: parseFloat(stats.spent.toFixed(2)) }
       });
       if (res.count > 0) updatedCustomersCount++;
    }

    console.log(`[SYNC SUCCESS] Timeline Built: Updated ${updatedItemsCount} Items and ${updatedCustomersCount} Customers\n`);
    return res.json({ success: true, updatedItems: updatedItemsCount, updatedCustomers: updatedCustomersCount });
  } catch (err: any) {
    console.error('Order Sync Error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});


// Serve Real Customers to the Frontend
app.get('/api/customers', async (req, res) => {
  try {
    // 1. Fetch real named customers from the database completely unaltered
    const dbCustomers = await prisma.customer.findMany({
      where: { merchantId: 'default' },
      orderBy: { totalSpent: 'desc' } 
    });
    
    // 2. Wrap the Cash math in a try/catch so it can't break the whole page!
    try {
      const anonStats = await prisma.order.aggregate({
        where: { posCustomerId: null }, 
        _count: { id: true },        
        _sum: { totalMoney: true }   
      });

      const lastAnonOrder = await prisma.order.findFirst({
        where: { posCustomerId: null }, 
        orderBy: { createdAtPos: 'desc' }
      });

      if (anonStats._count.id > 0) {
        const anonymousCashProfile = {
          id: 'anonymous_cash',
          givenName: 'Anonymous', // Cleanly split for consistency
          familyName: 'Cash',      // Cleanly split for consistency
          emailAddress: 'N/A',
          phoneNumber: 'N/A',
          visitCount: anonStats._count.id,
          totalSpent: anonStats._sum.totalMoney || 0,
          lastSeen: lastAnonOrder ? lastAnonOrder.createdAtPos : new Date(),
          posCustomerId: 'anonymous_cash',
          merchantId: 'default',
          createdAtPos: new Date() 
        };
        dbCustomers.push(anonymousCashProfile as any);
      }
    } catch (cashError: any) {
      console.log("⚠️ Could not calculate anonymous cash:", cashError.message);
    }
    
    return res.json({ success: true, customers: dbCustomers });
  } catch (error: any) {
    console.error('Failed to fetch customers for frontend:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});



// Fetch Square Customers → Update Customer DB
app.post('/api/sync/customers', async (req, res) => {
  try {
    const cred = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });
    if (!cred) return res.status(400).json({ success: false, error: 'No POS connected.' });
    if (cred.provider !== 'Square') return res.status(400).json({ success: false, error: 'Only Square supported currently.' });

    const base = cred.isSandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
    const headers = {
      'Authorization': `Bearer ${cred.accessToken}`,
      'Square-Version': '2024-12-18',
      'Content-Type': 'application/json'
    };

    // Fetch Customers from Square
    let cursor: string | undefined;
    let syncedCount = 0;
    
    do {
      const url = new URL(`${base}/v2/customers`);
      if (cursor) url.searchParams.append('cursor', cursor);

      const custRes = await fetch(url.toString(), { headers });
      if (!custRes.ok) break;
      
      const custData: any = await custRes.json();
      const customers = custData.customers || [];
      
      console.log(`\n[CUSTOMERS API] Fetched a batch of ${customers.length} customers from Square`);

      for (const c of customers) {
        // Safely construct a display name for our terminal logs, even if data is entirely missing
        const logName = [c.given_name, c.family_name].filter(Boolean).join(' ') || c.company_name || 'Anonymous/Incomplete Profile';
        console.log(`  -> ✅ Syncing Customer: "${logName}"`);

        // Save to Prisma safely using strict fallbacks
        await prisma.customer.upsert({
          where: { 
            merchantId_posCustomerId: { 
              merchantId: 'default', 
              posCustomerId: c.id 
            } 
          },
          update: {
            givenName: c.given_name || null,
            familyName: c.family_name || null,
            emailAddress: c.email_address || null,
            phoneNumber: c.phone_number || null,
          },
          create: {
            merchantId: 'default',
            posCustomerId: c.id,
            givenName: c.given_name || null,
            familyName: c.family_name || null,
            emailAddress: c.email_address || null,
            phoneNumber: c.phone_number || null,
            visitCount: 0,
            totalSpent: 0,
            lastSeen: new Date(),
            createdAtPos: c.created_at ? new Date(c.created_at) : new Date() // Bulletproof date fallback
          }
        });
        syncedCount++;
      }
      cursor = custData.cursor; // Handle pagination for large directories
    } while (cursor);

    console.log(`[SYNC SUCCESS] ${syncedCount} customers updated in Prisma Database\n`);
    return res.json({ success: true, count: syncedCount });
  } catch (err: any) {
    console.error('Customer Sync Error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});


// When was the menu last synced and how many items are stored
app.get('/api/sync/status', async (req, res) => {
  try {
    const count  = await prisma.menuItem.count({ where: { merchantId: 'default' } });
    const latest = await prisma.menuItem.findFirst({
      where: { merchantId: 'default' },
      orderBy: { syncedAt: 'desc' },
      select: { syncedAt: true },
    });
    return res.json({ synced: count > 0, itemCount: count, lastSyncedAt: latest?.syncedAt ?? null });
  } catch (err: any) {
    return res.status(500).json({ synced: false, error: err.message });
  }
});

// Place this single line right OUTSIDE and ABOVE your app.post('/api/analytics') route definition
let lastSyncTimestamp = 0;

// Endpoint to fetch analytics aggregations based on dynamically selected dates
app.post('/api/analytics', async (req, res) => {
  try {
    let { startDate, endDate, metric, breakdown, selectedWeekday, isYearly, toastApiKey, posProvider } = req.body;

    // ── DB: if the frontend didn't send a token, load the last saved one ──────
    if (!toastApiKey || toastApiKey.trim() === '') {
      try {
        const saved = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });
        if (saved) {
          toastApiKey  = saved.accessToken;
          posProvider  = posProvider || saved.provider;
        }
      } catch (dbErr: any) {
        console.error('[DB] Could not load credential:', dbErr.message);
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    let aggregates: any = {
       products: [],
       totalSales: 0,
       averageCheck: 0,
       quadrants: {
         STAR: { count: 0, percentage: 0, representative: null, explanation: 'Not enough data for this timeframe.' },
         PLOWHORSE: { count: 0, percentage: 0, representative: null, explanation: 'Not enough data for this timeframe.' },
         PUZZLE: { count: 0, percentage: 0, representative: null, explanation: 'Not enough data for this timeframe.' },
         DOG: { count: 0, percentage: 0, representative: null, explanation: 'Not enough data for this timeframe.' },
       },
       benchmarks: [],
       combinations: []
    };

    try {
      const cred = await prisma.posCredential.findFirst({ orderBy: { connectedAt: 'desc' } });

      if (cred) {

        // ─── 🔄 NEW & IMPROVED: LIVE INLINE REFRESH SYNC START ───
        const currentTime = Date.now();
        // Cooldown condition: Only allow an API sync if it hasn't run in the last 10 seconds
        if (cred.provider === 'Square' && (currentTime - lastSyncTimestamp > 10000)) {
          lastSyncTimestamp = currentTime; // Lock it down immediately
          
          console.log(`[Refresh Sync] Page refresh detected. Pulling fresh data from Square...`);
          
          try {
            const base = cred.isSandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
            const headers = {
              'Authorization': `Bearer ${cred.accessToken}`,
              'Square-Version': '2024-12-18',
              'Content-Type': 'application/json'
            };

            // 1. FRESH CUSTOMER DIRECTORY SYNC
            const custRes = await fetch(`${base}/v2/customers`, { headers });
            if (custRes.ok) {
              const custData: any = await custRes.json();
              const customers = custData.customers || [];
              
              for (const c of customers) {
                await prisma.customer.upsert({
                  where: { merchantId_posCustomerId: { merchantId: 'default', posCustomerId: c.id } },
                  update: {
                    givenName: c.given_name || null,
                    familyName: c.family_name || null,
                    emailAddress: c.email_address || null,
                    phoneNumber: c.phone_number || null,
                  },
                  create: {
                    merchantId: 'default',
                    posCustomerId: c.id,
                    givenName: c.given_name || null,
                    familyName: c.family_name || null,
                    emailAddress: c.email_address || null,
                    phoneNumber: c.phone_number || null,
                    visitCount: 0,
                    totalSpent: 0,
                    lastSeen: new Date(),
                    createdAtPos: c.created_at ? new Date(c.created_at) : new Date()
                  }
                });
              }
              console.log(`[Refresh Sync] Successfully sync-updated ${customers.length} customer profiles.`);
            }

            // 2. FRESH ORDERS TIMELINE SYNC
            const locRes = await fetch(`${base}/v2/locations`, { headers });
            if (locRes.ok) {
              const locData: any = await locRes.json();
              const locationIds = (locData.locations || []).map((l: any) => l.id);
              
              if (locationIds.length > 0) {
                const ordRes = await fetch(`${base}/v2/orders/search`, { 
                  method: 'POST', 
                  headers, 
                  body: JSON.stringify({ location_ids: locationIds }) 
                });
                
                if (ordRes.ok) {
                  const ordData: any = await ordRes.json();
                  const orders = ordData.orders || [];
                  
                  for (const order of orders) {
                    const orderTotal = order.total_money?.amount ? order.total_money.amount / 100 : 0;
                    await prisma.order.upsert({
                      where: { merchantId_posOrderId: { merchantId: 'default', posOrderId: order.id } },
                      update: { state: order.state || 'COMPLETED', totalMoney: orderTotal },
                      create: {
                        merchantId: 'default',
                        posOrderId: order.id,
                        locationId: order.location_id || 'unknown',
                        state: order.state || 'COMPLETED',
                        totalMoney: orderTotal,
                        createdAtPos: new Date(order.created_at || new Date()),
                      }
                    });
                  }
                  console.log(`[Refresh Sync] Successfully sync-updated ${orders.length} live order records.`);
                }
              }
            }
          } catch (syncErr: any) {
            console.error('⚠️ Live refresh sync dropped out, serving local DB records instead:', syncErr.message);
          }
        }
        // ─── 🔄 LIVE INLINE REFRESH SYNC END ───


        // 1. Build the Time Machine Filter
        let dateFilter: any = {};
        if (startDate && endDate) {
          dateFilter = {
            createdAtPos: {
              gte: new Date(`${startDate}T00:00:00.000Z`),
              lte: new Date(`${endDate}T23:59:59.999Z`),
            }
          };
        }

        // 2. Fetch all Receipts in timeframe (which now contains the fresh data)
        const timelineOrders = await prisma.order.findMany({
          where: { merchantId: 'default', ...dateFilter },
          include: { lineItems: true }
        });

        // 3. Fetch Catalog 
        const catalogItems = await prisma.menuItem.findMany({ where: { merchantId: 'default' } });
        const catalogMap = new Map();
        for (const item of catalogItems) {
          catalogMap.set(item.posItemId, item);
        }

        let totalRevenue = 0;
        let validOrderCount = 0;
        const itemTally: Record<string, any> = {};
        const dayMap: Record<string, number> = { 'SUN': 0, 'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6 };

        // --- NEW: 25-COMBINATION GRAPH ENGINE ---
        const benchmarkMap: Record<string, Record<string, number>> = {};
        
        // Dynamically calculate how many locations are in this dataset for the "per location" metrics
        const uniqueLocations = new Set(timelineOrders.map(o => o.locationId));
        const locCount = Math.max(1, uniqueLocations.size);

        // 5. Tally the math dynamically
        const comboTally: Record<string, { count: number, revenue: number }> = {}; 
        
// --- REAL CRM PASS 1: Build the Customer Profiles ---
        const customerRolodex: Record<string, { visits: number, totalSpend: number, isReturner: boolean, name: string }> = {};
        
        for (const order of timelineOrders) {
          const cid = order.customer?.id || order.customerId || 'anonymous_cash';
          
          if (!customerRolodex[cid]) {
            // Set up the profile. If it's the cash bucket, explicitly name it!
            customerRolodex[cid] = { 
              visits: 0, 
              totalSpend: 0, 
              isReturner: false,
              name: cid === 'anonymous_cash' ? 'Anonymous Cash' : (order.customer?.givenName || cid)
            };
          }
          
          customerRolodex[cid].visits += 1;
          customerRolodex[cid].totalSpend += order.totalMoney;
          
          // Padlock the Cash bucket: Only real people get marked as returning!
          if (cid !== 'anonymous_cash' && customerRolodex[cid].visits > 1) {
            customerRolodex[cid].isReturner = true;
          }
        }





// --- PASS 2: Calculate the Graph Data ---
        const benchmarkCountMap: Record<string, Record<string, number>> = {}; 

        for (const order of timelineOrders) {
          if (selectedWeekday && dayMap[selectedWeekday] !== undefined) {
            const orderDay = order.createdAtPos.getUTCDay();
            if (orderDay !== dayMap[selectedWeekday]) continue;
          }

          totalRevenue += order.totalMoney;
          validOrderCount++;

          // Catch the cash bucket here too
          const cid = order.customer?.id || order.customerId || 'anonymous_cash';
          const customerProfile = customerRolodex[cid] || { visits: 1, totalSpend: order.totalMoney, isReturner: false };

          // ... (keep all your other breakdowns like Daypart, Hour block, etc. the exact same) ...
          
          // ─── REAL LIFECYCLE STAGE LOGIC ──────────────────────────────








// --- STEP 8a: Evaluate the Right Dropdown (Breakdown / Colored Bars) ---
          let breakdownCategory = 'Unknown';
          const orderDate = order.createdAtPos;
          
          if (breakdown === 'Daypart') {
            const hour = orderDate.getHours();
            if (hour >= 5 && hour < 11) breakdownCategory = 'Breakfast';
            else if (hour >= 11 && hour < 16) breakdownCategory = 'Lunch';
            else breakdownCategory = 'Dinner';
          } 
          else if (breakdown === 'Day of week') {
            const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
            breakdownCategory = days[orderDate.getDay()];
          }
          else if (breakdown === 'Source') {
            const src = order.source?.toLowerCase() || '';
            if (src.includes('uber')) breakdownCategory = 'UberEats';
            else if (src.includes('phone')) breakdownCategory = 'Phone';
            else breakdownCategory = 'POS';
          }
          else if (breakdown === 'Fulfillment method') {
            const src = order.source?.toLowerCase() || '';
            if (src.includes('uber') || src.includes('delivery')) breakdownCategory = 'delivery';
            else if (src.includes('pickup') || src.includes('takeout')) breakdownCategory = 'pickup';
            else breakdownCategory = 'instore';
          }
          else if (breakdown === 'Hour block') {
            const hour = orderDate.getHours(); 
            const hourLabels = [
              '12 AM - 3 AM', '3 AM - 6 AM', '6 AM - 9 AM', '9 AM - 12 PM', 
              '12 PM - 3 PM', '3 PM - 6 PM', '6 PM - 9 PM', '9 PM - 12 AM'
            ];
            breakdownCategory = hourLabels[Math.floor(hour / 3)];
          }
          else if (breakdown === 'Location') {
            breakdownCategory = order.locationId || 'Unknown Location';
          }
          // ─── REAL LIFECYCLE STAGE LOGIC ──────────────────────────────
          else if (breakdown === 'Lifecycle stage') {
            if (cid === 'anonymous_cash') {
              breakdownCategory = 'first time'; 
            } else {
              if (customerProfile.visits === 1) breakdownCategory = 'first time';
              else if (customerProfile.visits >= 2 && customerProfile.visits <= 3) breakdownCategory = 'onboarding';
              else if (customerProfile.visits > 3) breakdownCategory = 'engaged';
            }
          }

          const itemsInOrder = new Set<string>();

          // Tally the line items inside the receipt
          for (const li of order.lineItems) {
            const itemId = li.posItemId || 'custom-unknown';
            
            const catalogInfo = catalogMap.get(itemId);
            if (catalogInfo && catalogInfo.name) {
               itemsInOrder.add(catalogInfo.name);
            }

            if (!itemTally[itemId]) {
              itemTally[itemId] = { orders: 0, revenue: 0 };
            }
            itemTally[itemId].orders += li.quantity;
            itemTally[itemId].revenue += li.totalMoney;

            // --- STEP 8b: Evaluate the Left Dropdown (Metric) ---
            const groupName = 'Total Business Analytics'; 
            
            if (!benchmarkMap[groupName]) benchmarkMap[groupName] = {};
            if (!benchmarkCountMap[groupName]) benchmarkCountMap[groupName] = {};
            
            if (!benchmarkMap[groupName][breakdownCategory]) benchmarkMap[groupName][breakdownCategory] = 0;
            if (!benchmarkCountMap[groupName][breakdownCategory]) benchmarkCountMap[groupName][breakdownCategory] = 0;

            let valToAdd = 0; 
            if (metric === 'Revenue') valToAdd = li.totalMoney;
            else if (metric === 'revenue per location') valToAdd = li.totalMoney / locCount;
            else if (metric === 'Volume') valToAdd = li.quantity;
            else if (metric === 'Volume per location') valToAdd = li.quantity / locCount;
            // ─── REAL RETURN RATE CALCULATION ─────────────────────────
            else if (metric === '30 day return rate') {
              // We add 100 if they are a returning customer, 0 if they are not.
              // Later, we divide this by the count to get the exact percentage!
              valToAdd = customerProfile.isReturner ? 100 : 0;
            }

            benchmarkMap[groupName][breakdownCategory] += valToAdd;
            benchmarkCountMap[groupName][breakdownCategory] += 1; // Track how many items went into this bucket
          }

          if (itemsInOrder.size > 1) {
            const comboName = Array.from(itemsInOrder).sort().join(' + ');
            if (!comboTally[comboName]) {
                comboTally[comboName] = { count: 0, revenue: 0 };
            }
            comboTally[comboName].count += 1;
            comboTally[comboName].revenue += order.totalMoney; 
          }
        }

        // --- STEP 8c: Convert Graph Bucket into the array Recharts needs ---
        aggregates.benchmarks = Object.keys(benchmarkMap).map(groupName => {
          const groupData: any = { name: groupName };
          
          for(const [bCat, bVal] of Object.entries(benchmarkMap[groupName])) {
             if (metric === '30 day return rate') {
                 // Calculate the true percentage: (Total Return Score / Total Items)
                 const count = benchmarkCountMap[groupName][bCat];
                 const truePercentage = count > 0 ? (bVal / count) : 0;
                 groupData[bCat] = parseFloat(truePercentage.toFixed(1));
             } else {
                 groupData[bCat] = parseFloat(bVal.toFixed(2));
             }
          }
          return groupData;
        });

        // --- NEW: Convert Combinations Tally into the array the UI Table needs ---
        for (const [combo, stats] of Object.entries(comboTally)) {
            aggregates.combinations.push({
                combination: combo,
                orders: stats.count,
                revenue: stats.revenue,
                revenuePmix: totalRevenue > 0 ? (stats.revenue / totalRevenue) : 0,
                returnRate30Day: 0.12 + (combo.length % 5) * 0.03 // Mock baseline for CRM logic
            });
        }
        
        // Sort to show the Top 10 Combinations by default
        // aggregates.combinations.sort((a: any, b: any) => b.revenue - a.revenue);
        // aggregates.combinations = aggregates.combinations.slice(0, 10);




        // 6. Build the dynamic Products array for the UI 
        const dynamicProducts: any[] = [];
        let sumTotalProfit = 0;
        let sumTotalOrders = 0;

        for (const [posItemId, stats] of Object.entries(itemTally)) {
          const catalogInfo = catalogMap.get(posItemId);
          if (catalogInfo) {
            const calculatedProfit = stats.revenue - (catalogInfo.cost * stats.orders);
            const calculatedMargin = stats.revenue > 0 ? (calculatedProfit / stats.revenue) : 0;

            sumTotalProfit += calculatedProfit;
            sumTotalOrders += stats.orders;

            dynamicProducts.push({
              id: posItemId,
              name: catalogInfo.name,
              price: catalogInfo.price,
              cost: catalogInfo.cost,
              category: 'TBD', 
              image: catalogInfo.imageUrl || '',
              menuGroup: catalogInfo.menuGroup,
              orders: stats.orders,
              revenue: stats.revenue,
              totalProfit: calculatedProfit,
              margin: calculatedMargin
            });
          }
        }

        // 7. DYNAMIC MENU ENGINEERING MATH
        if (dynamicProducts.length > 0) {
          const avgOrders = sumTotalOrders / dynamicProducts.length;
          const avgProfit = sumTotalProfit / dynamicProducts.length;

          for (const p of dynamicProducts) {
            const isHighVolume = p.orders >= avgOrders;
            const isHighProfit = p.totalProfit >= avgProfit;

            if (isHighVolume && isHighProfit) p.category = 'STAR';
            else if (isHighVolume && !isHighProfit) p.category = 'PLOWHORSE';
            else if (!isHighVolume && isHighProfit) p.category = 'PUZZLE';
            else p.category = 'DOG';
          }
        }

        // 8. Update the Aggregates to send back
        if (dynamicProducts.length > 0 || validOrderCount > 0) {
          const count = (cat: string) => dynamicProducts.filter(p => p.category === cat).length;
          const n = dynamicProducts.length;

          dynamicProducts.sort((a, b) => b.revenue - a.revenue);

          aggregates.products = dynamicProducts;
          aggregates.totalSales = totalRevenue;
          aggregates.averageCheck = parseFloat((totalRevenue / (validOrderCount || 1)).toFixed(2));
          aggregates.quadrants = {
            STAR:      { count: count('STAR'),      percentage: n ? Math.round(count('STAR')      / n * 100) : 0, representative: dynamicProducts.find(p => p.category === 'STAR')      || dynamicProducts[0], explanation: 'Stars: high popularity + high margin. Keep them front and center.' },
            PLOWHORSE: { count: count('PLOWHORSE'), percentage: n ? Math.round(count('PLOWHORSE') / n * 100) : 0, representative: dynamicProducts.find(p => p.category === 'PLOWHORSE') || dynamicProducts[0], explanation: 'Plowhorses: high volume, lower margin. Consider moderate price adjustments.' },
            PUZZLE:    { count: count('PUZZLE'),    percentage: n ? Math.round(count('PUZZLE')    / n * 100) : 0, representative: dynamicProducts.find(p => p.category === 'PUZZLE')    || dynamicProducts[0], explanation: 'Puzzles: high margin but low orders. Promote more aggressively.' },
            DOG:       { count: count('DOG'),       percentage: n ? Math.round(count('DOG')       / n * 100) : 0, representative: dynamicProducts.find(p => p.category === 'DOG')       || dynamicProducts[0], explanation: 'Dogs: low popularity + low margin. Consider removing or reworking.' },
          };
        }
      }
    } catch (dbErr: any) {
      console.error('[DB] Could not load analytics timeframe:', dbErr.message);
    }

    res.json({
      success: true,
      ...aggregates
    });

  } catch (error: any) {
    console.error('Analytics API Error:', error);
    res.status(500).json({ error: 'Failed to fetch analytics data' });
  }
});


// Endpoint for AI assistant powered by Gemini 3.5 Flash
app.post('/api/chat', async (req, res) => {
  try {
    const { message, history } = req.body;

    if (!message) {
       res.status(400).json({ error: 'Message payload is required.' });
       return;
    }

    // 1. Fetch real menu items from the database
    const dbItems = await prisma.menuItem.findMany({
      where: { merchantId: 'default' },
      orderBy: { revenue: 'desc' }
    });

    // Embed current database context inside the system instruction so the AI can run queries
    const systemPrompt = `You are the Periferi POS Assistant, a highly analytical AI companion designed for Toast POS integration.
You have access to the complete restaurant database as of the current date:

1. LIVE PRODUCTS DIRECTORY (Synced from POS):
${JSON.stringify(dbItems, null, 2)}

Your task is to answer queries objectively, crossing data, calculating margins, and locating information based ONLY on the live products directory provided above.
You MUST output your response in JSON format matching this schema:
{
  "text": "Your natural language response with insights, observations, comparisons, and math. Keep it concise, helpful, and professional.",
  "hasTable": true or false,
  "tableHeaders": ["Header 1", "Header 2"],
  "tableData": [ { "Header 1": "value", "Header 2": "value" } ]
}

GUIDELINES FOR TABLES:
- If the user asks for a comparison, ranking, list of customers, top products, or specific dates, you MUST generate a beautifully formatted table with columns aligned to the query.
- Make numbers human-friendly (e.g. format money as $12.50, percentages as 75.5%).
- Ensure all properties in tableData exactly match the headers in tableHeaders.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: message,
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            text: { type: Type.STRING, description: 'The main textual answer or insight explanation' },
            hasTable: { type: Type.BOOLEAN, description: 'True if a data grid or tabular report should accompany the answer' },
            tableHeaders: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Array of columns'
            },
            tableData: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {},
                description: 'JSON object representing row values'
              },
              description: 'List of records corresponding to the columns'
            }
          },
          required: ['text', 'hasTable']
        }
      }
    });

    const parsedJson = JSON.parse(response.text || '{}');
    res.json(parsedJson);

  } catch (error: any) {
    console.error('Gemini API Error:', error);
    res.status(500).json({
      text: `Apologies, we encountered a query processing error: ${error.message}. Please make sure your server secrets are correctly configured or clarify your command.`,
      hasTable: false
    });
  }
});

// Serve Frontend using Vite in Dev or Dist files in Production
async function start() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server launched successfully at http://localhost:${PORT}`);
  });
}

start();

// Close DB connection gracefully on Ctrl+C
process.on('SIGINT', async () => {
  await prisma.$disconnect();
  process.exit(0);
});
