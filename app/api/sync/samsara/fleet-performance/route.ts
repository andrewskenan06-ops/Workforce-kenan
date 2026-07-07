// /app/api/sync/samsara/fleet-performance/route.ts
// Syncs fleet performance data: fuel, MPG, costs, efficiency from Samsara

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const SAMSARA_API_BASE = 'https://api.samsara.com';

// Conversion factors
const ML_TO_GALLONS = 3785.41;
const METERS_TO_MILES = 1609.34;
const MS_TO_HOURS = 3600000;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '7');
  
  const sql = neon(process.env.DATABASE_URL!);
  
  const endDate = new Date();
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  const results = {
    synced: 0,
    errors: [] as string[],
    data: [] as any[],
  };
  
  try {
    // Fetch fuel-energy report from Samsara
    const url = `${SAMSARA_API_BASE}/fleet/reports/vehicles/fuel-energy?startDate=${encodeURIComponent(startDate.toISOString())}&endDate=${encodeURIComponent(endDate.toISOString())}`;
    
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
    const vehicleReports = data.data?.vehicleReports || [];
    
    for (const report of vehicleReports) {
      try {
        const vehicle = report.vehicle || {};
        const vehicleId = vehicle.id;
        const vehicleName = vehicle.name;
        const vin = vehicle.externalIds?.['samsara.vin'] || '';
        const serial = vehicle.externalIds?.['samsara.serial'] || '';
        
        // Convert units
        const fuelConsumedGallons = report.fuelConsumedMl / ML_TO_GALLONS;
        const distanceMiles = report.distanceTraveledMeters / METERS_TO_MILES;
        const engineRunHours = report.engineRunTimeDurationMs / MS_TO_HOURS;
        const engineIdleHours = report.engineIdleTimeDurationMs / MS_TO_HOURS;
        
        // Calculate derived metrics
        const idlePercentage = engineRunHours > 0 
          ? (engineIdleHours / engineRunHours) * 100 
          : 0;
        const costPerMile = distanceMiles > 0 
          ? (report.estFuelEnergyCost?.amount || 0) / distanceMiles 
          : 0;
        
        // Create unique key for this report period
        const reportUniqueKey = `${vehicleId}_${startDate.toISOString().split('T')[0]}_${endDate.toISOString().split('T')[0]}`;
        
        // Upsert to database
        await sql`
          INSERT INTO samsara_fleet_performance (
            report_unique_key,
            report_start_date,
            report_end_date,
            samsara_vehicle_id,
            vehicle_name,
            vin,
            serial,
            mpg,
            fuel_consumed_gallons,
            fuel_consumed_ml,
            distance_miles,
            distance_meters,
            estimated_fuel_cost,
            currency_code,
            carbon_emissions_kg,
            engine_run_time_hours,
            engine_run_time_ms,
            engine_idle_time_hours,
            engine_idle_time_ms,
            idle_percentage,
            cost_per_mile,
            synced_at,
            updated_at
          ) VALUES (
            ${reportUniqueKey},
            ${startDate.toISOString()},
            ${endDate.toISOString()},
            ${vehicleId},
            ${vehicleName},
            ${vin},
            ${serial},
            ${report.efficiencyMpge || 0},
            ${fuelConsumedGallons},
            ${report.fuelConsumedMl || 0},
            ${distanceMiles},
            ${report.distanceTraveledMeters || 0},
            ${report.estFuelEnergyCost?.amount || 0},
            ${report.estFuelEnergyCost?.currencyCode || 'USD'},
            ${report.estCarbonEmissionsKg || 0},
            ${engineRunHours},
            ${report.engineRunTimeDurationMs || 0},
            ${engineIdleHours},
            ${report.engineIdleTimeDurationMs || 0},
            ${idlePercentage},
            ${costPerMile},
            NOW(),
            NOW()
          )
          ON CONFLICT (report_unique_key) 
          DO UPDATE SET
            mpg = EXCLUDED.mpg,
            fuel_consumed_gallons = EXCLUDED.fuel_consumed_gallons,
            fuel_consumed_ml = EXCLUDED.fuel_consumed_ml,
            distance_miles = EXCLUDED.distance_miles,
            distance_meters = EXCLUDED.distance_meters,
            estimated_fuel_cost = EXCLUDED.estimated_fuel_cost,
            carbon_emissions_kg = EXCLUDED.carbon_emissions_kg,
            engine_run_time_hours = EXCLUDED.engine_run_time_hours,
            engine_run_time_ms = EXCLUDED.engine_run_time_ms,
            engine_idle_time_hours = EXCLUDED.engine_idle_time_hours,
            engine_idle_time_ms = EXCLUDED.engine_idle_time_ms,
            idle_percentage = EXCLUDED.idle_percentage,
            cost_per_mile = EXCLUDED.cost_per_mile,
            synced_at = NOW(),
            updated_at = NOW()
        `;
        
        results.synced++;
        results.data.push({
          vehicleName,
          mpg: report.efficiencyMpge?.toFixed(2),
          gallonsUsed: fuelConsumedGallons.toFixed(1),
          miles: distanceMiles.toFixed(1),
          fuelCost: `$${(report.estFuelEnergyCost?.amount || 0).toFixed(2)}`,
          runTimeHours: engineRunHours.toFixed(1),
          idleTimeHours: engineIdleHours.toFixed(1),
          idlePercent: `${idlePercentage.toFixed(0)}%`,
          costPerMile: `$${costPerMile.toFixed(2)}`,
        });
        
      } catch (err: any) {
        results.errors.push(`Vehicle ${report.vehicle?.name}: ${err.message}`);
      }
    }
    
    return NextResponse.json({
      success: true,
      period: {
        startDate: startDate.toISOString().split('T')[0],
        endDate: endDate.toISOString().split('T')[0],
        days,
      },
      fuel: results,
    });
    
  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message,
    }, { status: 500 });
  }
}