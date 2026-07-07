// Holding page shown to anyone hitting the employee portal while it's paused
// pre-launch. Middleware rewrites /employee/* here when EMPLOYEE_PORTAL_ENABLED
// is not 'true' in the environment.

export const dynamic = 'force-static';

export default function EmployeePortalComingSoon() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-6">
      <div className="max-w-md w-full text-center">
        <h1 className="text-2xl font-semibold text-gray-900 mb-3">
          Employee Portal — Coming Soon
        </h1>
        <p className="text-gray-600 leading-relaxed">
          We&apos;re putting the finishing touches on the employee dashboard.
          You&apos;ll receive a text from Cummin Landscape Supply when it&apos;s
          ready to use.
        </p>
        <p className="text-sm text-gray-400 mt-8">
          Questions? Reach out to your manager.
        </p>
      </div>
    </div>
  );
}
