// /app/api/sync/samsara/trips/route.ts
// Syncs trip-level data from Samsara engineStates endpoint

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);
const SAMSARA_API_BASE = 'https://api.samsara.com';
const YARD_ADDRESS_ID = '28714456'; // Conley Fulfilment Center

interface EngineState {
  time: string;
  value: 'On' | 'Off' | 'Idle';
  decorations?: {
    gps?: {
      latitude: number;
      longitude: number;
      reverseGeo?: { formattedLocation: string };
      address?: { id: string; name: string };
    };
  };
}

interface Trip {
  vehicleId: string;
  vehicleName: string;
  tripDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  startLocation: string;
  startAddressId: string;
  startLat: number;
  startLng: number;
  endLocation: string;
  endAddressId: string;
  endLat: number;
  endLng: number;
  startedAtYard: boolean;
  endedAtYard: boolean;
}

function toEasternDate(isoString: string): string {
  const d = new Date(isoString);
  return d.toLocaleDateString('en-US', { timeZone: 'America/New_York' });
}

function processEngineStatesToTrips(vehicleId: string, vehicleName: string, engineStates: EngineState[], targetDate: string): Trip[] {
  const trips: Trip[] = [];
  let tripStart: EngineState | null = null;

  for (let i = 0; i < engineStates.length; i++) {
    const state = engineStates[i];
    const stateDate = toEasternDate(state.time);
    
    // Only process events for the target date
    if (stateDate !== targetDate) continue;

    if (state.value === 'On') {
      // Trip starting
      tripStart = state;
    } else if ((state.value === 'Off' || state.value === 'Idle') && tripStart) {
      // Trip ending
      const startTime = new Date(tripStart.time);
      const endTime = new Date(state.time);
      const durationMinutes = Math.round((endTime.getTime() - startTime.getTime()) / 60000);

      // Only count trips longer than 1 minute and less than 8 hours
      if (durationMinutes > 1 && durationMinutes < 480) {
        const startGps = tripStart.decorations?.gps;
        const endGps = state.decorations?.gps;

        trips.push({
          vehicleId,
          vehicleName,
          tripDate: targetDate,
          startTime: tripStart.time,
          endTime: state.time,
          durationMinutes,
          startLocation: startGps?.reverseGeo?.formattedLocation || startGps?.address?.name || 'Unknown',
          startAddressId: startGps?.address?.id || '',
          startLat: startGps?.latitude || 0,
          startLng: startGps?.longitude || 0,
          endLocation: endGps?.reverseGeo?.formattedLocation || endGps?.address?.name || 'Unknown',
          endAddressId: endGps?.address?.id || '',
          endLat: endGps?.latitude || 0,
          endLng: endGps?.longitude || 0,
          startedAtYard: startGps?.address?.id === YARD_ADDRESS_ID,
          endedAtYard: endGps?.address?.id === YARD_ADDRESS_ID,
        });
      }
      tripStart = null;
    }
  }

  return trips;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const days = parseInt(searchParams.get('days') || '7');
  const singleDate = searchParams.get('date'); // Optional: sync specific date YYYY-MM-DD

  let synced = 0;
  const errors: string[] = [];
  const allTrips: Trip[] = [];

  try {
    // Process each day separately for accurate trip boundaries
    for (let d = 0; d < days; d++) {
      const targetDate = singleDate 
        ? new Date(singleDate)
        : new Date(Date.now() - d * 24 * 60 * 60 * 1000);
      
      const startOfDay = new Date(targetDate);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(targetDate);
      endOfDay.setHours(23, 59, 59, 999);

      const targetDateStr = toEasternDate(targetDate.toISOString());

      // Fetch engine states with GPS decorations
      const url = `${SAMSARA_API_BASE}/fleet/vehicles/stats/history?types=engineStates&decorations=gps&startTime=${startOfDay.toISOString()}&endTime=${endOfDay.toISOString()}`;

      const response = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${process.env.SAMSARA_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        errors.push(`API error for ${targetDateStr}: ${response.status}`);
        continue;
      }

      const data = await response.json();
      const vehicles = data.data || [];

      for (const vehicle of vehicles) {
        try {
          const engineStates = vehicle.engineStates || [];
          if (engineStates.length === 0) continue;

          const trips = processEngineStatesToTrips(
            vehicle.id,
            vehicle.name,
            engineStates,
            targetDateStr
          );

          for (const trip of trips) {
            const tripUniqueKey = `${trip.vehicleId}_${trip.startTime}`;

            await sql`
              INSERT INTO samsara_trips (
                trip_unique_key,
                samsara_vehicle_id,
                vehicle_name,
                trip_date,
                start_time,
                end_time,
                duration_minutes,
                start_location,
                start_address_id,
                start_lat,
                start_lng,
                end_location,
                end_address_id,
                end_lat,
                end_lng,
                started_at_yard,
                ended_at_yard,
                updated_at
              ) VALUES (
                ${tripUniqueKey},
                ${trip.vehicleId},
                ${trip.vehicleName},
                ${trip.tripDate},
                ${trip.startTime},
                ${trip.endTime},
                ${trip.durationMinutes},
                ${trip.startLocation},
                ${trip.startAddressId},
                ${trip.startLat},
                ${trip.startLng},
                ${trip.endLocation},
                ${trip.endAddressId},
                ${trip.endLat},
                ${trip.endLng},
                ${trip.startedAtYard},
                ${trip.endedAtYard},
                NOW()
              )
              ON CONFLICT (trip_unique_key) DO UPDATE SET
                vehicle_name = EXCLUDED.vehicle_name,
                end_time = EXCLUDED.end_time,
                duration_minutes = EXCLUDED.duration_minutes,
                end_location = EXCLUDED.end_location,
                end_address_id = EXCLUDED.end_address_id,
                end_lat = EXCLUDED.end_lat,
                end_lng = EXCLUDED.end_lng,
                ended_at_yard = EXCLUDED.ended_at_yard,
                updated_at = NOW()
            `;
            synced++;
            allTrips.push(trip);
          }
        } catch (err: any) {
          errors.push(`${vehicle.name} ${targetDateStr}: ${err.message}`);
        }
      }

      // Only process single date if specified
      if (singleDate) break;
    }

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      days,
      trips: {
        synced,
        errors,
        sample: allTrips.slice(0, 5), // Show first 5 trips
      },
    });

  } catch (error: any) {
    return NextResponse.json({
      success: false,
      error: error.message,
    }, { status: 500 });
  }
}