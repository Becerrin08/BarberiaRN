import { Routes } from '@angular/router';
import { Bienvenida } from './components/bienvenida/bienvenida';

export const routes: Routes = [
  { path: '', component: Bienvenida },
  { path: '**', redirectTo: '' }
];