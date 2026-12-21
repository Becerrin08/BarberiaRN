import { Injectable } from '@angular/core';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import { BehaviorSubject } from 'rxjs';

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  phone?: string;
  role: 'client' | 'apprentice' | 'owner';
  is_active: boolean;
  no_show_count: number;
  completed_cuts: number;
  avatar_url?: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class SupabaseService {
  private supabase: SupabaseClient;

  private currentUser = new BehaviorSubject<User | null>(null);
  currentUser$ = this.currentUser.asObservable();

  private currentProfile = new BehaviorSubject<UserProfile | null>(null);
  currentProfile$ = this.currentProfile.asObservable();

  constructor() {
    this.supabase = createClient(environment.supabaseUrl, environment.supabaseKey);

    this.supabase.auth.getUser().then(({ data }) => {
      this.handleUserChange(data.user ?? null);
    });

    this.supabase.auth.onAuthStateChange((_event, session) => {
      this.handleUserChange(session?.user ?? null);
    });
  }

  private async handleUserChange(user: User | null) {
    this.currentUser.next(user);
    if (user) {
      await this.loadUserProfile(user.id);
    } else {
      this.currentProfile.next(null);
    }
  }

  async loadUserProfile(userId: string) {
    const { data, error } = await this.supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (!error && data) {
      this.currentProfile.next(data as UserProfile);
    }
  }

  async refreshProfile() {
    const userId = this.currentUser.value?.id;
    if (userId) {
      await this.loadUserProfile(userId);
    }
  }

  get client() {
    return this.supabase;
  }

  async signInWithGoogle() {
    return await this.supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });
  }

  async signOut() {
    this.currentProfile.next(null);
    return await this.supabase.auth.signOut();
  }
}