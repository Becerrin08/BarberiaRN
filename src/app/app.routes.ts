import { Routes } from '@angular/router';
import { Home } from './pages/home/home';
import { Booking } from './pages/booking/booking';
import { Admin } from './pages/admin/admin';
import { Profile } from './pages/profile/profile';

export const routes: Routes = [
  { path: '', component: Home },
  { path: 'agendar', component: Booking },
  { path: 'admin', component: Admin },
  { path: 'perfil', component: Profile },
  { path: '**', redirectTo: '' }
];