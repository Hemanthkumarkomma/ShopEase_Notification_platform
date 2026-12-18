import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AsyncPipe, DatePipe, NgFor, NgIf, SlicePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AdminService, EventService, ResilienceService, SignalRService, ToastService } from '../core/services';
import { EventModel, EventStatistics, ProcessingStatus, Settings } from '../core/models';
import { environment } from '../../environments/environment';
import { interval } from 'rxjs';

@Component({
  standalone: true, imports: [NgFor, NgIf, AsyncPipe, DatePipe, SlicePipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page admin-page"><div class="page-heading"><div><span class="eyebrow">ADMIN OVERVIEW</span><h1>Admin Dashboard</h1><p>Monitor event processing and recent system activity.</p></div><a routerLink="/admin/monitoring" class="btn secondary"><lucide-icon name="activity" size="16" /> System health</a></div>
      <div class="stats-grid"><article class="card stat-card" *ngFor="let stat of stats"><span class="stat-icon" [class]="stat.color"><lucide-icon [name]="stat.icon" size="22" /></span><span>{{stat.label}}</span><strong>{{admin.statisticsAvailable ? stat.value : '—'}}</strong><small>{{admin.statisticsAvailable ? 'Event count' : 'Data unavailable'}}</small></article></div>
      <div class="dashboard-grid"><section class="card dashboard-card"><div class="card-title"><div><h2>Processing Status</h2><p>Event distribution by status</p></div><span class="badge" [class.successful]="admin.statisticsAvailable">{{admin.statisticsAvailable ? 'Available' : 'Unavailable'}}</span></div>
        <div class="chart-layout"><div class="donut" [style.background]="admin.statisticsAvailable ? gradient : '#e3eaf5'"><div><strong>{{admin.statisticsAvailable ? (environment.mock ? events.events.length : admin.statistics.totalEvents) : '—'}}</strong><small>Total Events</small></div></div><div class="chart-legend"><div *ngFor="let entry of breakdown"><span class="legend-dot" [style.background]="entry.color"></span><span>{{entry.label}}</span><strong>{{admin.statisticsAvailable ? entry.value : '—'}}</strong></div></div></div>
      </section><section class="card dashboard-card"><div class="card-title"><div><h2>Recent Events</h2><p>Latest activity across the system</p></div><a routerLink="/admin/events">View all →</a></div><div class="recent-event" *ngFor="let event of events.events$ | async | slice:0:5"><span class="round-icon" [class.red]="event.processingStatus === 'Failed' || event.processingStatus === 'DLQ'"><lucide-icon [name]="event.eventType.includes('Order') ? 'truck' : event.processingStatus === 'Failed' ? 'x-circle' : 'check'" size="17" /></span><div><strong>{{event.eventType}}</strong><small>{{event.timestamp | date:'MMM d, h:mm a'}}</small></div><span class="badge" [class]="event.processingStatus.toLowerCase()">{{event.processingStatus}}</span></div><p *ngIf="!events.events.length" class="muted">No recent events available.</p></section></div>
      <section class="card quick-card"><span class="round-icon blue"><lucide-icon name="zap" size="19" /></span><div><h3>Test your system's resilience</h3><p>Simulate failures, retries and real-time event processing.</p></div><a routerLink="/admin/monitoring" class="btn primary">Open monitoring <lucide-icon name="arrow-right" size="16" /></a></section>
    </div>`
})
export class DashboardComponent {
  readonly environment = environment;
  readonly events = inject(EventService);     
  readonly admin = inject(AdminService);     
  constructor() {
    this.events.refresh(); this.admin.refreshStatistics();
    interval(5000).pipe(takeUntilDestroyed()).subscribe(() => { this.events.refresh(); this.admin.refreshStatistics(); });
  }
  get stats() {
    const e = this.events.events;
    const values = environment.mock ? {
      totalEvents: e.length, pending: e.filter(x => x.processingStatus === 'Pending').length, sent: e.filter(x => x.processingStatus === 'Sent').length,
      failed: e.filter(x => x.processingStatus === 'Failed').length, dlq: e.filter(x => x.processingStatus === 'DLQ').length
    } : this.admin.statistics;
    return [
      { label: 'Total Events', value: values.totalEvents, icon: 'layout-grid', color: 'blue' },
      { label: 'Pending', value: values.pending, icon: 'activity', color: 'orange' },
      { label: 'Sent', value: values.sent, icon: 'check-circle-2', color: 'green' },
      { label: 'Failed', value: values.failed, icon: 'x-circle', color: 'red' },
      { label: 'DLQ', value: values.dlq, icon: 'database', color: 'orange' }
    ];
  }
  get breakdown() { return [
    { label: 'Pending', color: '#e5ad31', value: this.count('Pending') }, { label: 'Processing', color: '#8a59dc', value: this.count('Processing') },
    { label: 'Sent', color: '#2575ee', value: this.count('Sent') }, { label: 'Failed', color: '#ed5368', value: this.count('Failed') },
    { label: 'DLQ', color: '#ff9c31', value: this.count('DLQ') }
  ]; }
  count(status: ProcessingStatus): number {
    if (environment.mock) return this.events.events.filter(e => e.processingStatus === status).length;
    const countByStatus: Record<ProcessingStatus, keyof EventStatistics> = {
      Pending: 'pending', Processing: 'processing', Sent: 'sent', Failed: 'failed', DLQ: 'dlq'
    };
    return Number(this.admin.statistics[countByStatus[status]]);
  }
  get gradient(): string {
    let start = 0; const total = (environment.mock ? this.events.events.length : this.admin.statistics.totalEvents) || 1;
    const segments = this.breakdown.map(item => { const end = start + item.value / total * 100; const part = `${item.color} ${start}% ${end}%`; start = end; return part; });
    return `conic-gradient(${segments.join(', ')})`;
  }
}

@Component({
  standalone: true, imports: [NgFor, NgIf, FormsModule, DatePipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page"><div class="page-heading"><div><span class="eyebrow">EVENT PIPELINE</span><h1>Events</h1><p>Monitor and manage notification events.</p></div><a routerLink="/admin/monitoring" class="btn primary"><lucide-icon name="activity" size="16" /> Resilience testing</a></div>
      <section class="card table-card"><div class="table-toolbar filters"><div class="search-field"><lucide-icon name="search" size="18" /><input [(ngModel)]="query" placeholder="Search events or users" aria-label="Search events"></div><select [(ngModel)]="status" aria-label="Filter by status"><option value="">All statuses</option><option *ngFor="let s of statuses">{{s}}</option></select><select [(ngModel)]="type" aria-label="Filter by event type"><option value="">All types</option><option *ngFor="let t of types">{{t}}</option></select><input type="date" [(ngModel)]="date" aria-label="Filter by date"></div>
        <div class="table-scroll"><table><thead><tr><th>EVENT ID</th><th>EVENT TYPE</th><th>USER</th><th>CREATED AT</th><th>STATUS</th><th>RETRIES</th><th>TIME</th><th>ERROR</th><th>ACTIONS</th></tr></thead><tbody><tr *ngFor="let event of filtered"><td><strong>{{event.eventId}}</strong></td><td>{{event.eventType}}</td><td>{{event.userId}}</td><td>{{event.timestamp | date:'MMM d, h:mm a'}}</td><td><span class="badge" [class]="event.processingStatus.toLowerCase()">{{event.processingStatus}}</span></td><td>{{event.retryCount}}</td><td>{{event.processingTime ? event.processingTime + ' ms' : '—'}}</td><td>{{event.error || '—'}}</td><td><div class="table-actions"><a [routerLink]="['/admin/retry-details']" [queryParams]="{id:event.eventId}">Details</a><button *ngIf="event.processingStatus === 'Failed' || event.processingStatus === 'DLQ'" class="link-button" (click)="events.retry(event)">Retry</button><button *ngIf="event.processingStatus !== 'DLQ'" class="link-button danger" (click)="events.toDlq(event)">DLQ</button></div></td></tr></tbody></table></div><div *ngIf="!filtered.length" class="empty compact">No events match your filters.</div>
      </section>
    </div>`
})
export class EventsComponent {
  readonly events = inject(EventService); query = ''; status = ''; type = ''; date = '';
  constructor() {
    this.events.refresh();   
    interval(5000).pipe(takeUntilDestroyed()).subscribe(() => this.events.refresh());
  }
  readonly statuses = ['Pending', 'Processing', 'Sent', 'Failed', 'DLQ'];
  get types(): string[] { return [...new Set(this.events.events.map(e => e.eventType))]; }
  get filtered(): EventModel[] { return this.events.events.filter(e => `${e.eventId} ${e.eventType} ${e.userId}`.toLowerCase().includes(this.query.toLowerCase()) && (!this.status || e.processingStatus === this.status) && (!this.type || e.eventType === this.type) && (!this.date || e.timestamp.startsWith(this.date))); }
}
@Component({
  standalone: true, imports: [NgFor, NgIf, AsyncPipe, DatePipe, SlicePipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page admin-page"><div class="page-heading"><div><span class="eyebrow">SYSTEM OPERATIONS</span><h1>Monitoring</h1><p>System health and resilience testing.</p></div><span class="badge">Auto-refreshing every 5 seconds</span></div>
      <div class="monitor-grid"><section class="card monitor-card"><div class="card-title"><div><h2>System Health</h2><p>Current service connectivity</p></div><lucide-icon name="activity" size="21" /></div><ng-container *ngIf="admin.health$ | async as health"><p *ngIf="!health.length" class="muted">System health is unavailable.</p><div class="health-row" *ngFor="let service of health"><span class="round-icon" [class.red]="service.status === 'Unhealthy' || service.status === 'Disconnected' || service.status === 'Unavailable' || service.status === 'Degraded'"><lucide-icon [name]="service.status === 'Unhealthy' || service.status === 'Disconnected' || service.status === 'Unavailable' || service.status === 'Degraded' ? 'x' : 'check'" size="16" /></span><strong>{{service.name}}</strong><span [class.error]="service.status === 'Unhealthy' || service.status === 'Disconnected' || service.status === 'Unavailable' || service.status === 'Degraded'">{{service.status}}</span></div><div class="circuit" *ngIf="health.length"><span>Circuit breaker</span><strong>{{resilience.circuit$ | async}}</strong></div></ng-container></section>
        <section class="card monitor-card"><div class="card-title"><div><h2>Resilience Testing</h2><p>Execute scenarios against the running event system.</p></div><lucide-icon name="shield-check" size="21" /></div>
          <div class="simulation-buttons"><button class="btn sim-blue" (click)="resilience.fail('Service Bus')"><lucide-icon name="cloud" size="17" /> Simulate Service Bus Failure</button><button class="btn sim-orange" (click)="resilience.fail('Azure Function')"><lucide-icon name="zap" size="17" /> Simulate Function Failure</button><button class="btn sim-green" (click)="resilience.duplicate()"><lucide-icon name="copy" size="17" /> Send Duplicate Event</button><button class="btn sim-red" (click)="resilience.dlq()"><lucide-icon name="circle-alert" size="17" /> Send Message to DLQ</button><button class="btn sim-purple" (click)="resilience.generate()"><lucide-icon name="play" size="17" /> Generate 100 Events</button><button class="btn sim-cyan" (click)="resilience.disconnect()"><lucide-icon name="wifi-off" size="17" /> Simulate SignalR Disconnect</button></div>
        </section></div><section class="card activity-card"><div class="card-title"><div><h2>Simulation Activity</h2><p>Actions requested in this session</p></div><a routerLink="/admin/events">View events →</a></div><ng-container *ngIf="resilience.activity$ | async as activities"><p *ngIf="!activities.length" class="muted">No simulation activity in this session.</p><div class="activity-row" *ngFor="let activity of activities"><span class="status-dot"></span>{{activity}}</div></ng-container></section>
      <section class="card activity-card"><div class="card-title"><div><h2>Recent System Events</h2><p>Latest user and transaction activity</p></div><a routerLink="/admin/events">View all events →</a></div><div class="recent-event" *ngFor="let event of events.events$ | async | slice:0:5"><div><strong>{{event.eventType}}</strong><small>{{event.userId}} · {{event.timestamp | date:'MMM d, h:mm a'}}</small></div><span class="badge" [class]="event.processingStatus.toLowerCase()">{{event.processingStatus}}</span></div><p *ngIf="!events.events.length" class="muted">No recent events available.</p></section>
    </div>`
})
export class MonitoringComponent {
  readonly admin = inject(AdminService); readonly resilience = inject(ResilienceService); readonly events = inject(EventService);
  constructor() {
    this.admin.refreshHealth(); this.events.refresh();
    interval(5000).pipe(takeUntilDestroyed()).subscribe(() => { this.admin.refreshHealth(); this.events.refresh(); });
  }
}

@Component({
  standalone:   true, imports: [NgIf, NgFor, DatePipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page narrow-page"><div class="page-heading"><div><span class="eyebrow">EVENT RECOVERY</span><h1>Retry Details</h1><p>Inspect attempts and manage event recovery.</p></div><a routerLink="/admin/events">← Back to events</a></div>
      <section class="card retry-card" *ngIf="event; else missing"><div class="retry-heading"><div><h2>Event ID: <span>{{event.eventId}}</span></h2><p>Attempts: <strong>{{event.retryCount}}</strong></p></div><span class="badge" [class]="event.processingStatus.toLowerCase()">{{event.processingStatus}}</span></div>
        <div class="timeline retry-timeline"><div class="timeline-step current" *ngFor="let attempt of resilience.attempts(event)"><span class="timeline-dot"><lucide-icon name="circle" size="12" /></span><div><strong>Attempt {{attempt.attempt}} – {{attempt.reason}}</strong><small>{{attempt.timestamp | date:'h:mm a'}}</small></div></div><p *ngIf="!event.retryCount" class="muted">No retry attempts yet.</p></div>
        <div class="retry-final"><lucide-icon name="circle-alert" size="19" /> Final Status: {{event.processingStatus === 'DLQ' ? 'Moved to DLQ' : event.processingStatus}}</div><div class="button-row"><button class="btn primary" (click)="events.retry(event)"><lucide-icon name="rotate-cw" size="16" /> Retry Again</button><button class="btn secondary" (click)="events.toDlq(event)">Move to DLQ</button><a routerLink="/admin/events" class="btn secondary">View Event</a></div>
      </section><ng-template #missing><div class="card empty"><h2>Event not found</h2><a routerLink="/admin/events">View events</a></div></ng-template>
    </div>`
})
export class RetryDetailsComponent {
  readonly events = inject(EventService); readonly resilience = inject(ResilienceService); private readonly route = inject(ActivatedRoute);
  constructor() {
    const id = this.route.snapshot.queryParamMap.get('id');
    if (id) this.events.loadEvent(id);
    this.events.refresh();  



  }
  get event(): EventModel | undefined { const id = this.route.snapshot.queryParamMap.get('id') || 'EVT-003'; return this.events.events.find(e => e.eventId === id); }
}     

@Component({
  standalone: true, imports: [FormsModule, LucideAngularModule],
  template: `
    <div class="page narrow-page"><div class="page-heading"><div><span class="eyebrow">CONFIGURATION</span><h1>Settings</h1><p>Configure your notification resilience policies.</p></div></div>
      <form class="settings-grid" (ngSubmit)="save()"><section class="card settings-card"><div class="card-title"><div><h2>Retry Policy</h2><p>Control how failed events are retried.</p></div><lucide-icon name="rotate-cw" size="21" /></div><div class="form-grid"><div><label for="attempts">Maximum Retry Attempts</label><input id="attempts" name="attempts" type="number" min="1" max="10" [(ngModel)]="settings.maxAttempts" required></div><div><label for="delay">Retry Delay (ms)</label><input id="delay" name="delay" type="number" min="0" [(ngModel)]="settings.retryDelay" required></div><div><label for="timeout">Timeout Duration (ms)</label><input id="timeout" name="timeout" type="number" min="1" [(ngModel)]="settings.timeout" required></div></div></section>
        <section class="card settings-card"><div class="card-title"><div><h2>Circuit Breaker</h2><p>Protect services during repeated failures.</p></div><lucide-icon name="shield-check" size="21" /></div><div class="form-grid"><div><label for="threshold">Circuit Breaker Threshold</label><input id="threshold" name="threshold" type="number" min="1" [(ngModel)]="settings.circuitThreshold" required></div><div><label for="duration">Circuit Breaker Duration (seconds)</label><input id="duration" name="duration" type="number" min="1" [(ngModel)]="settings.circuitDuration" required></div><div><label for="retention">Notification Retention (days)</label><input id="retention" name="retention" type="number" min="1" [(ngModel)]="settings.retention" required></div></div></section>
        <section class="card settings-card"><h2>Delivery options</h2><label class="preference"><span><strong>DLQ Enabled</strong><small>Move exhausted events to the dead-letter queue.</small></span><input type="checkbox" class="switch" name="dlq" [(ngModel)]="settings.dlqEnabled"></label><label class="preference"><span><strong>SignalR Auto Reconnect</strong><small>Reconnect automatically after a connection loss.</small></span><input type="checkbox" class="switch" name="reconnect" [(ngModel)]="settings.autoReconnect"></label></section><div><button class="btn primary" type="submit">Save Settings</button></div>
      </form>
    </div>`
})
export class SettingsComponent {    


      
  private readonly admin = inject(AdminService); private readonly toast = inject(ToastService);
  settings: Settings = { ...this.admin.settings };
  constructor() {
    this.admin.loadSettings();
    this.admin.settings$.subscribe(settings => this.settings = { ...settings });
  }
  save(): void {
    this.admin.save(this.settings).subscribe({
      next: () => this.toast.show('Settings saved.', 'success'),
      error: () => this.toast.show('Unable to save settings.', 'error')
    });
  }            
}
 


                  


    





                                                          

   










