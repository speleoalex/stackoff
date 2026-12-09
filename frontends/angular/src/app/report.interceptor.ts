import { HttpErrorResponse, HttpResponse, type HttpInterceptorFn } from '@angular/common/http';
import { tap } from 'rxjs';
import { apiBase, reportRequest } from '../../../common/api';

// Every call to the backend goes through HttpClient, so one interceptor times them all
// for the shell page.
export const reportToShell: HttpInterceptorFn = (request, next) => {
  const startedAt = performance.now();
  const path = request.urlWithParams.slice(apiBase.length);
  const report = (status: number, serverTiming: string | null) =>
    reportRequest(request.method, path, status, startedAt, serverTiming);
  return next(request).pipe(
    tap({
      next: (event) => {
        if (event instanceof HttpResponse) report(event.status, event.headers.get('Server-Timing'));
      },
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse) report(error.status, error.headers.get('Server-Timing'));
      },
    }),
  );
};
