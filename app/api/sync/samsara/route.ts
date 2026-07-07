// /app/api/sync/samsara/route.ts
// Samsara Fleet API → Neon PostgreSQL Sync
// Fixed to use correct API endpoints and data structures

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);
const SAMSARA_API_BASE = 'https://api.samsara.com';

// ============================================
// SYNC VEHICLES (Master list)
// ============================================
async function syncVehicles() {
  const response = await fetch(`${SAMSARA_API_BASE}/fleet/vehicles`, {
    headers: {
      'Authorization': `Bearer ${process.env.SAMSARA_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Samsara API error: ${response.status}`);
  }

  const data = await response.json();
  const vehicles = data.data || [];
  
  let synced = 0;
  const errors: string[] = [];

  for (const vehicle of vehicles) {
    try {
      await sql`
        INSERT INTO samsara_vehicles (
          samsara_vehicle_id,
          name,
          vin,
          serial,
          make,
          model,
          year,
          license_plate,
          updated_at
        ) VALUES (
          ${vehicle.id},
          ${vehicle.name || null},
          ${vehicle.externalIds?.['samsara.vin'] || null},
          ${vehicle.externalIds?.['samsara.serial'] || null},
          ${vehicle.make || null},
          ${vehicle.model || null},
          ${vehicle.year || null},
          ${vehicle.licensePlate || null},
          NOW()
        )
        ON CONFLICT (samsara_vehicle_id) DO UPDATE SET
          name = EXCLUDED.name,
          vin = EXCLUDED.vin,
          serial = EXCLUDED.serial,
          make = EXCLUDED.make,
          model = EXCLUDED.model,
          year = EXCLUDED.year,
          license_plate = EXCLUDED.license_plate,
          updated_at = NOW()
      `;
      synced++;
    } catch (error: any) {
      errors.push(`Vehicle ${vehicle.name}: ${error.message}`);
    }
  }

  return { synced, errors };
}

// ============================================
// SYNC DRIVERS (Master list)
// ============================================
async function syncDrivers() {
  const response = await fetch(`${SAMSARA_API_BASE}/fleet/drivers`, {
    headers: {
      'Authorization': `Bearer ${process.env.SAMSARA_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Samsara API error: ${response.status}`);
  }

  const data = await response.json();
  const drivers = data.data || [];
  
  let synced = 0;
  const errors: string[] = [];

  for (const driver of drivers) {
    try {
      await sql`
        INSERT INTO samsara_drivers (
          samsara_driver_id,
          name,
          username,
          phone,
          license_number,
          license_state,
          updated_at
        ) VALUES (
          ${driver.id},
          ${driver.name || null},
          ${driver.username || null},
          ${driver.phone || null},
          ${driver.licenseNumber || null},
          ${driver.licenseState || null},
          NOW()
        )
        ON CONFLICT (samsara_driver_id) DO UPDATE SET
          name = EXCLUDED.name,
          username = EXCLUDED.username,
          phone = EXCLUDED.phone,
          license_number = EXCLUDED.license_number,
          license_state = EXCLUDED.license_state,
          updated_at = NOW()
      `;
      synced++;
    } catch (error: any) {
      errors.push(`Driver ${driver.name}: ${error.message}`);
    }
  }

  return { synced, errors };
}

// ============================================
// SYNC VEHICLE STATS HISTORY (Odometer, Engine, Fuel)
// ============================================
async function syncStatsHistory(startDate: string, endDate: string) {
  const url = `${SAMSARA_API_BASE}/fleet/vehicles/stats/history?startTime=${startDate}&endTime=${endDate}&types=obdOdometerMeters,engineStates,fuelPercents`;
  
  const response = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${process.env.SAMSARA_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Samsara API error: ${response.status}`);
  }

  const data = await response.json();
  const vehicles = data.data || [];
  
  let synced = 0;
  const errors: string[] = [];

  for (const vehicle of vehicles) {
    try {
      // Get the latest odometer reading
      const odometerReadings = vehicle.obdOdometerMeters || [];
      const latestOdometer = odometerReadings.length > 0 
        ? odometerReadings[odometerReadings.length - 1] 
        : null;
      
      // Get engine states to calculate engine hours
      const engineStates = vehicle.engineStates || [];
      
      // Get fuel percent
      const fuelReadings = vehicle.fuelPercents || [];
      const latestFuel = fuelReadings.length > 0 
        ? fuelReadings[fuelReadings.length - 1] 
        : null;

      // Calculate total engine-on time in this period
      let engineOnSeconds = 0;
      for (let i = 0; i < engineStates.length - 1; i++) {
        if (engineStates[i].value === 'On') {
          const startTime = new Date(engineStates[i].time).getTime();
          const endTime = new Date(engineStates[i + 1].time).getTime();
          engineOnSeconds += (endTime - startTime) / 1000;
        }
      }
      const engineHours = engineOnSeconds / 3600;

      // Convert odometer from meters to miles
      const odometerMiles = latestOdometer 
        ? Math.round(latestOdometer.value * 0.000621371) 
        : null;

      // Use the date from the latest reading for the record date
      const recordDate = latestOdometer?.time 
        ? latestOdometer.time.split('T')[0] 
        : endDate.split('T')[0];

      await sql`
        INSERT INTO samsara_daily_summary (
          samsara_vehicle_id,
          vehicle_name,
          report_date,
          odometer_miles,
          engine_hours,
          fuel_percent,
          updated_at
        ) VALUES (
          ${vehicle.id},
          ${vehicle.name || null},
          ${recordDate},
          ${odometerMiles},
          ${Math.round(engineHours * 100) / 100},
          ${latestFuel?.value || null},
          NOW()
        )
        ON CONFLICT (samsara_vehicle_id, report_date) DO UPDATE SET
          vehicle_name = EXCLUDED.vehicle_name,
          odometer_miles = EXCLUDED.odometer_miles,
          engine_hours = EXCLUDED.engine_hours,
          fuel_percent = EXCLUDED.fuel_percent,
          updated_at = NOW()
      `;
      synced++;
    } catch (error: any) {
      errors.push(`Stats ${vehicle.name}: ${error.message}`);
    }
  }

  return { synced, errors };
}

// ============================================
// SYNC FUEL REPORT
// ============================================
async function syncFuel(startDate: string, endDate: string) {
  // Fuel endpoint uses startDate/endDate format YYYY-MM-DD
  const start = startDate.split('T')[0];
  const end = endDate.split('T')[0];
  
  const url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/fuel-energy?startDate=${start}&endDate=${end}`;
  
  const response = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${process.env.SAMSARA_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Samsara Fuel API error: ${response.status} - ${errorText}`);
  }

  const data = await response.json();
  const vehicles = data.data || [];
  
  let synced = 0;
  const errors: string[] = [];

  for (const vehicle of vehicles) {
    try {
      // Convert fuel used from gallons or liters
      const fuelUsedGallons = vehicle.fuelUsedGallons || vehicle.fuelUsedLiters * 0.264172 || 0;
      const distanceMiles = vehicle.distanceMiles || vehicle.distanceMeters * 0.000621371 || 0;
      const mpg = distanceMiles > 0 && fuelUsedGallons > 0 
        ? Math.round((distanceMiles / fuelUsedGallons) * 100) / 100 
        : null;

      await sql`
        INSERT INTO samsara_fuel (
          samsara_vehicle_id,
          vehicle_name,
          report_date,
          fuel_used_gallons,
          distance_miles,
          mpg,
          idle_hours,
          updated_at
        ) VALUES (
          ${vehicle.vehicle?.id || vehicle.id},
          ${vehicle.vehicle?.name || vehicle.name || null},
          ${end},
          ${Math.round(fuelUsedGallons * 100) / 100},
          ${Math.round(distanceMiles * 100) / 100},
          ${mpg},
          ${vehicle.idleHours || null},
          NOW()
        )
        ON CONFLICT (samsara_vehicle_id, report_date) DO UPDATE SET
          vehicle_name = EXCLUDED.vehicle_name,
          fuel_used_gallons = EXCLUDED.fuel_used_gallons,
          distance_miles = EXCLUDED.distance_miles,
          mpg = EXCLUDED.mpg,
          idle_hours = EXCLUDED.idle_hours,
          updated_at = NOW()
      `;
      synced++;
    } catch (error: any) {
      errors.push(`Fuel ${vehicle.vehicle?.name || vehicle.name}: ${error.message}`);
    }
  }

  return { synced, errors };
}

// ============================================
// MAIN HANDLER
// ============================================
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const syncType = searchParams.get('type') || 'all';
  const days = parseInt(searchParams.get('days') || '7');

  const endDate = new Date().toISOString();
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const results: any = {
    success: true,
    timestamp: new Date().toISOString(),
    startDate: startDate.split('T')[0],
    endDate: endDate.split('T')[0],
    syncType,
  };

  try {
    if (syncType === 'all' || syncType === 'vehicles') {
      results.vehicles = await syncVehicles();
    }

    if (syncType === 'all' || syncType === 'drivers') {
      results.drivers = await syncDrivers();
    }

    if (syncType === 'all' || syncType === 'stats') {
      results.stats = await syncStatsHistory(startDate, endDate);
    }

    if (syncType === 'all' || syncType === 'fuel') {
      results.fuel = await syncFuel(startDate, endDate);
    }

    return NextResponse.json(results);

  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message,
      timestamp: new Date().toISOString(),
    }, { status: 500 });
  }
}