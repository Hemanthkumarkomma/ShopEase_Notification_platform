import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { importProvidersFrom } from '@angular/core';
import { LucideAngularModule, ShoppingBag, Search, Bell, UserRound, LogOut, Home, Package, LayoutGrid, ShoppingCart, Menu, X, ArrowRight, ArrowLeft, Plus, Minus, Trash2, CreditCard, Check, CheckCircle2, XCircle, CircleAlert, Info, Truck, Gift, ShieldCheck, Activity, Settings, List, RotateCw, Database, Wifi, WifiOff, Cloud, Zap, Copy, Play, Clock, Eye, Smartphone, Laptop, Headphones, Footprints, Watch, Backpack, ChevronDown, ChevronRight, LockKeyhole, Mail, Phone, User, Box, Filter, Circle, RefreshCw, Radio, Server, ArrowDown, SlidersHorizontal } from 'lucide-angular';
import { AppComponent } from './app/app.component';
import { routes } from './app/app.routes';
import { authInterceptor } from './app/core/auth.interceptor';

bootstrapApplication(AppComponent, { providers: [
  provideRouter(routes), provideHttpClient(withInterceptors([authInterceptor])),
  importProvidersFrom(LucideAngularModule.pick({ ShoppingBag, Search, Bell, UserRound, LogOut, Home, Package, LayoutGrid, ShoppingCart, Menu, X, ArrowRight, ArrowLeft, Plus, Minus, Trash2, CreditCard, Check, CheckCircle2, XCircle, CircleAlert, Info, Truck, Gift, ShieldCheck, Activity, Settings, List, RotateCw, Database, Wifi, WifiOff, Cloud, Zap, Copy, Play, Clock, Eye, Smartphone, Laptop, Headphones, Footprints, Watch, Backpack, ChevronDown, ChevronRight, LockKeyhole, Mail, Phone, User, Box, Filter, Circle, RefreshCw, Radio, Server, ArrowDown, SlidersHorizontal }))
] })
  .catch(error => console.error(error));
