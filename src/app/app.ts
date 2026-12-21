import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet, RouterLink, Router } from '@angular/router';
import {RouterLinkActive} from '@angular/router';
import { SupabaseService, UserProfile } from './services/supabase';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App implements OnInit {
  private supabaseService = inject(SupabaseService);
  private router = inject(Router);

  profile: UserProfile | null = null;

  ngOnInit() {
    this.supabaseService.currentProfile$.subscribe((profile) => {
      this.profile = profile;
    });
  }

  loginGoogle() {
    this.supabaseService.signInWithGoogle();
  }

  async logout() {
    await this.supabaseService.signOut();
    this.router.navigate(['/']);
  }
}