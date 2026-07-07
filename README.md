# Chief Analytics Officer (CAO)

AI-Powered CFO, CMO & COO Assistant for Cummin Landscape Supply

## 🎯 Goal

Achieve and maintain **10-15% net income margins** while paying down debt.
Target EBITDA: **$650K - $1M**

## 🚀 Quick Start

```bash
# Install dependencies
npm install --legacy-peer-deps

# Set up environment variables
cp .env.example .env.local
# Edit .env.local with your Neon database credentials

# Run development server
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000)

## 📁 Project Structure

```
chief_analytics_officer/
├── app/
│   ├── (dashboard)/          # Dashboard pages with navigation
│   │   ├── cfo/              # CFO Module
│   │   │   ├── page.tsx      # Executive Summary
│   │   │   ├── gross-margin/ # Gross Margin Analysis
│   │   │   ├── sales/        # Sales Analytics
│   │   │   ├── pl/           # P&L Details
│   │   │   ├── labor/        # Labor Costs
│   │   │   └── budget/       # Budget vs Actual
│   │   ├── coo/              # COO Module
│   │   │   ├── trucking/     # Truck Fleet
│   │   │   ├── fuel/         # Fuel Tracking
│   │   │   └── production/   # Dirt Division
│   │   ├── cmo/              # CMO Module
│   │   │   ├── marketing/    # Marketing ROI
│   │   │   ├── seo/          # SEO Intelligence
│   │   │   └── customers/    # Customer Analytics
│   │   └── ai/               # AI Assistant
│   └── api/
│       └── metrics/          # API Routes
│           ├── summary/      # Executive summary endpoint
│           ├── gross-margin/ # Margin analysis endpoint
│           └── sales/        # Sales data endpoint
├── components/
│   ├── ui/                   # Reusable UI components
│   ├── charts/               # Chart components
│   └── modules/              # Module-specific components
├── lib/
│   ├── db.ts                 # Database connection
│   └── utils.ts              # Utility functions
└── types/
    └── index.ts              # TypeScript types
```

## 🗄️ Database

Using **Neon PostgreSQL** with 21 tables containing 3.3M+ rows:

### Financial Tables
- `general_ledger` - 2.3M rows, all GL transactions
- `sales_by_item` - 338K rows, item-level sales
- `sales_transactions` - 178K rows, transaction headers
- `paycheck` - 144K rows, payroll data

### Operations Tables
- `truck_data` - Fleet metrics
- `deliveries_shipped_detail` - Delivery details
- `fuel_bills` - Fuel purchases
- `production_data` - Dirt division output
- `employee_time` - Time tracking

### Marketing Tables
- `marketing_data` - Ad platform metrics
- `google_search_console` - SEO data
- `shopping_cart` - Abandoned cart data
- `call_data` - Phone call tracking

## 🔌 API Endpoints

| Endpoint | Description |
|----------|-------------|
| `/api/metrics/summary` | Executive dashboard metrics |
| `/api/metrics/gross-margin` | Margin by period/category/product |
| `/api/metrics/sales` | Sales by source/customer/product |

### Query Parameters

- `period`: `today`, `wtd`, `mtd`, `ytd`, `last30`, `last90`, `last12months`
- `groupBy`: Varies by endpoint
- `limit`: Number of results (default 20)

## 🎨 Brand Colors

| Color | Hex | Usage |
|-------|-----|-------|
| Crisp Blue | `#0082CA` | Primary actions, headers |
| Vivid Green | `#00CE7C` | Success, on-target metrics |
| Navy | `#023F62` | Titles, emphasis |

## 📊 Key Features

### Implemented ✅
- [x] Executive Summary with P&L
- [x] Gross Margin Dashboard
- [x] Sales Analytics
- [x] Period selector (YTD, MTD, etc.)
- [x] Responsive navigation
- [x] Target progress indicators

### Coming Soon 🚧
- [ ] Labor Cost Dashboard
- [ ] Budget vs Actual
- [ ] Trucking Analytics
- [ ] Fuel Tracking
- [ ] Production Metrics
- [ ] Marketing ROI
- [ ] SEO Intelligence
- [ ] AI Natural Language Queries
- [ ] NetSuite Writeback

## 💰 Monthly Costs

| Service | Cost |
|---------|------|
| Vercel Pro | $20 |
| Neon PostgreSQL | $15-25 |
| AWS S3 | $5 |
| **Total** | **~$40-50** |

## 🔧 Tech Stack

- **Framework**: Next.js 15 + React 19
- **Database**: Neon PostgreSQL (serverless)
- **Styling**: Tailwind CSS
- **Charts**: Recharts
- **Icons**: Lucide React
- **Hosting**: Vercel
