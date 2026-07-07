import { Suspense } from 'react';
import TruckingClient from './client';

export const metadata = {
  title: 'Trucking Division | Chief Analytics Officer',
  description: 'Fleet performance, product value delivered & logistics P&L',
};

export default function TruckingPage() {
  return (
    <Suspense fallback={
      <div className="p-8">
        <div className="animate-pulse space-y-4">
          <div className="h-8 bg-gray-200 rounded w-1/3"></div>
          <div className="grid grid-cols-4 gap-4">
            <div className="h-32 bg-gray-200 rounded-xl"></div>
            <div className="h-32 bg-gray-200 rounded-xl"></div>
            <div className="h-32 bg-gray-200 rounded-xl"></div>
            <div className="h-32 bg-gray-200 rounded-xl"></div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="h-80 bg-gray-200 rounded-xl"></div>
            <div className="h-80 bg-gray-200 rounded-xl"></div>
          </div>
        </div>
      </div>
    }>
      <TruckingClient />
    </Suspense>
  );
}