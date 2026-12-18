import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { TokenService } from './token.service';

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith(`${environment.apiUrl}/`)) return next(request);
  const tokens = inject(TokenService);
  const router = inject(Router);
  const http = inject(HttpClient);
  const authRoute = /\/auth\/(login|register|refresh-token)(?:[?#]|$)/.test(request.url);
  const logoutRoute = /\/auth\/logout(?:[?#]|$)/.test(request.url);
  const accessToken = tokens.accessToken();
  const authenticatedRequest = !authRoute && accessToken
    ? request.clone({ setHeaders: { Authorization: `Bearer ${accessToken}` } })
    : request;

  return next(authenticatedRequest).pipe(catchError((error: unknown) => {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401 || authRoute || logoutRoute || !tokens.refreshToken())
      return throwError(() => error);

    const refreshToken = tokens.refreshToken();
    return tokens.refresh(http).pipe(
      catchError(refreshError => {
        if (tokens.refreshToken() === refreshToken) {
          tokens.clear();
          localStorage.removeItem('shopease-user');
          sessionStorage.removeItem('shopease-user');
          void router.navigate(['/login']);
        }
        return throwError(() => refreshError);
      }),
      switchMap(response => {
        return next(request.clone({ setHeaders: { Authorization: `Bearer ${response.accessToken}` } }));
      })
    );
  }));
};
