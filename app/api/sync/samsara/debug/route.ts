// /app/api/sync/samsara/debug/route.ts
// Debug endpoint to see raw Samsara API responses

import { NextRequest, NextResponse } from 'next/server';

const SAMSARA_API_BASE = 'https://api.samsara.com';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const endpoint = searchParams.get('endpoint') || 'vehicles';
  const vehicleId = searchParams.get('vehicleId') || '281474978368636'; // Default to truck 007
  
  const endTime = new Date().toISOString();
  const startTime = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  
  try {
    let url = '';
    
    switch (endpoint) {
      case 'vehicles':
        url = `${SAMSARA_API_BASE}/fleet/vehicles`;
        break;
      case 'drivers':
        url = `${SAMSARA_API_BASE}/fleet/drivers`;
        break;
      case 'fuel':
        // Fuel & energy report - try with startDate/endDate and RFC 3339
        url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/fuel-energy?startDate=${encodeURIComponent(startTime)}&endDate=${encodeURIComponent(endTime)}`;
        break;
      case 'fuel2':
        // Fuel & energy report - try with startTime/endTime parameters
        url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/fuel-energy?startTime=${encodeURIComponent(startTime)}&endTime=${encodeURIComponent(endTime)}`;
        break;
      case 'fuel3':
        // Vehicle fuel report (different endpoint)
        url = `${SAMSARA_API_BASE}/fleet/vehicles/fuel?startTime=${startTime}&endTime=${endTime}`;
        break;
      case 'efficiency':
        // Efficiency report which may have MPG
        url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/stats?startTime=${startTime}&endTime=${endTime}&types=fuelPercents,engineStates,obdOdometerMeters`;
        break;
      case 'idling':
        // Idling report
        url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/idling?startTime=${startTime}&endTime=${endTime}`;
        break;
      case 'stats-history':
        // Historical stats for all vehicles - engine states, odometer
        url = `${SAMSARA_API_BASE}/fleet/vehicles/stats/history?startTime=${startTime}&endTime=${endTime}&types=obdOdometerMeters,engineStates,fuelPercents`;
        break;
      case 'vehicle-stats':
        // Single vehicle historical stats
        url = `${SAMSARA_API_BASE}/fleet/vehicles/${vehicleId}/stats/history?startTime=${startTime}&endTime=${endTime}&types=obdOdometerMeters,engineStates,fuelPercents,gps`;
        break;
      case 'safety':
        // Safety events/scores
        url = `${SAMSARA_API_BASE}/fleet/vehicles/safety/events?startTime=${startTime}&endTime=${endTime}`;
        break;
      case 'utilization':
        // Vehicle utilization report  
        url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/utilization?startTime=${startTime}&endTime=${endTime}`;
        break;
      case 'hos':
        // Hours of service logs
        url = `${SAMSARA_API_BASE}/fleet/hos/daily-logs?startTime=${startTime}&endTime=${endTime}`;
        break;
      default:
        url = `${SAMSARA_API_BASE}/fleet/${endpoint}`;
    }

    const response = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${process.env.SAMSARA_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
    });

    const data = await response.json();

    return NextResponse.json({
      endpoint,
      url,
      status: response.status,
      dataKeys: Object.keys(data),
      sampleData: data.data ? (Array.isArray(data.data) ? data.data.slice(0, 2) : data.data) : data,
      fullResponse: data,
    });

  } catch (error: any) {
    return NextResponse.json({
      error: error.message,
    }, { status: 500 });
  }
}