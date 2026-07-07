// Trucking Division Types
// Maps to NetSuite saved searches: Delivery_Tat, Truck_Data, Fuel_Bills, General_Ledger

export interface TruckPerformance {
  truck_number: string;
  deliveries: number;
  miles_driven: number;
  engine_hours: number;
  drive_time: number;
  time_on_site: number;
  product_revenue: number;
  delivery_revenue: number;
  fuel_cost: number;
  maintenance_cost: number;
  avg_tat: number;
}

export interface TruckingPL {
  period: string;
  delivery_revenue: number;
  landed_cost: number;
  trucking_expense: number;
  product_value: number;
  net_income: number;
}

export interface DeliveryByZone {
  zone: string;
  zone_code: string;
  deliveries: number;
  revenue: number;
  product_value: number;
  avg_distance: number;
}

export interface ProductByClass {
  item_class: string;
  quantity: number;
  value: number;
  deliveries: number;
}

export interface FuelData {
  period: string;
  gallons: number;
  cost: number;
  price_per_gallon: number;
}

export interface TruckingSummary {
  total_deliveries: number;
  total_miles: number;
  total_product_revenue: number;
  total_delivery_revenue: number;
  total_fuel_cost: number;
  avg_cost_per_mile: number;
  avg_product_per_delivery: number;
  total_net_profit: number;
  active_trucks: number;
}

export interface TruckingDashboardData {
  summary: TruckingSummary;
  truck_performance: TruckPerformance[];
  trucking_pl: TruckingPL[];
  deliveries_by_zone: DeliveryByZone[];
  products_by_class: ProductByClass[];
  fuel_data: FuelData[];
  period: string;
  last_updated: string;
}