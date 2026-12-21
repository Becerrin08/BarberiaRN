import { Component, OnInit, inject, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { SupabaseService, UserProfile } from '../../services/supabase';

export interface ServiceItem {
  id: number;
  name: string;
  duration_minutes: number;
  owner_price: number;
  apprentice_price: number;
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.css'
})
export class Home implements OnInit {
  private supabaseService = inject(SupabaseService);
  private cdr = inject(ChangeDetectorRef);

  services: ServiceItem[] = [];
  profile: UserProfile | null = null;
  loadingServices = true;

  async ngOnInit() {
    this.supabaseService.currentProfile$.subscribe((p) => {
      this.profile = p;
      this.cdr.detectChanges();
    });

    const { data, error } = await this.supabaseService.client
      .from('services')
      .select('*')
      .order('id', { ascending: true });

    if (error) {
      console.error('Error cargando servicios:', error);
    } else if (data) {
      this.services = data;
    }

    this.loadingServices = false;
    this.cdr.detectChanges();
  }

  loginGoogle() {
    this.supabaseService.signInWithGoogle();
  }
}