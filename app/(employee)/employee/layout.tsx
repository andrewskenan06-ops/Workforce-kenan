import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Employee Portal | Cummin Landscape Supply',
};

export default function EmployeeMetadataLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
