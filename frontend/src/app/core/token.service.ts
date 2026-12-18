import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, finalize, shareReplay, tap, throwError } from 'rxjs';
import { environment } from '../../environments/environment';

export interface TokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  userId: string;
  fullName: string;
  email: string;
  role: string;
}

@Injectable({ providedIn: 'root' })
export class TokenService {
  private pendingRefresh?: { token: string; request: Observable<TokenResponse> };

  refresh(http: HttpClient): Observable<TokenResponse> {
    const token = this.refreshToken();
    if (!token) return throwError(() => new Error('Session expired. Please sign in again.'));
    if (this.pendingRefresh?.token === token) return this.pendingRefresh.request;
    const request = http.post<TokenResponse>(`${environment.apiUrl}/auth/refresh-token`, { refreshToken: token }).pipe(
      tap(response => {
        if (this.refreshToken() !== token) throw new Error('The session changed during token refresh.');
        this.update(response);
      }),
      finalize(() => {
        if (this.pendingRefresh?.token === token) this.pendingRefresh = undefined;
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    this.pendingRefresh = { token, request };
    return request;
  }

  private storage(): Storage {
    return localStorage.getItem('shopease-remember') === 'true' ? localStorage : sessionStorage;
  }

  accessToken(): string | null {
    return localStorage.getItem('shopease-access-token') || sessionStorage.getItem('shopease-access-token');
  }

  hasValidAccessToken(): boolean {
    const token = this.accessToken();
    if (!token) return false;
    try {
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
      return typeof payload.exp === 'number' && payload.exp * 1000 > Date.now();
    } catch {
      return false;
    }
  }

  role(): 'admin' | 'customer' | null {
    const token = this.accessToken();
    if (!token) return null;
    try {
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
      const claim = payload['http://schemas.microsoft.com/ws/2008/06/identity/claims/role'] ?? payload['role'];
      const role = typeof claim === 'string' ? claim.toLowerCase() : '';
      return role === 'admin' || role === 'customer' ? role : null;
    } catch {
      return null;
    }
  }

  refreshToken(): string | null {
    return localStorage.getItem('shopease-refresh-token') || sessionStorage.getItem('shopease-refresh-token');
  }

  save(response: TokenResponse, remember: boolean): void {
    this.clear();
    localStorage.setItem('shopease-remember', String(remember));
    const target = remember ? localStorage : sessionStorage;
    target.setItem('shopease-access-token', response.accessToken);
    target.setItem('shopease-refresh-token', response.refreshToken);
  }

  update(response: TokenResponse): void {
    const target = this.storage();
    target.setItem('shopease-access-token', response.accessToken);
    target.setItem('shopease-refresh-token', response.refreshToken);
  }

  clear(): void {
    for (const key of ['shopease-access-token', 'shopease-refresh-token']) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
    localStorage.removeItem('shopease-remember');
  }
}
