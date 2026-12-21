import { Component, OnInit, inject, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { QRCodeComponent } from 'angularx-qrcode';
import { SupabaseService, UserProfile } from '../../services/supabase';
import { LoyaltyReward } from '../booking/booking';
import { uploadUserAvatar } from '../../services/avatar';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, QRCodeComponent],
  templateUrl: './profile.html',
  styleUrl: './profile.css',
})
export class Profile implements OnInit {
  private supabaseService = inject(SupabaseService);
  private cdr = inject(ChangeDetectorRef);

  profile: UserProfile | null = null;
  activeReward: LoyaltyReward | null = null;

  firstName = '';
  lastName = '';
  phone = '';

  saving = false;
  saveMsg = '';
  saveError = false;

  uploadingAvatar = false;
  avatarMsg = '';
  avatarError = false;

  ngOnInit() {
    this.supabaseService.currentProfile$.subscribe(async (p) => {
      this.profile = p;
      if (p) {
        this.splitNameIntoFields(p.full_name || '');
        this.phone = (p as any).phone || '';
        await this.loadLoyalty(p);
      }
      this.cdr.detectChanges();
    });
  }

  private splitNameIntoFields(fullName: string) {
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) {
      this.firstName = '';
      this.lastName = '';
    } else if (parts.length === 1) {
      this.firstName = parts[0];
      this.lastName = '';
    } else {
      this.firstName = parts[0];
      this.lastName = parts.slice(1).join(' ');
    }
  }

  getInitials(name?: string | null): string {
    const clean = (name || 'U').trim();
    const parts = clean.split(/\s+/);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'U';
  }

  async onAvatarSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';

    if (!file || !this.profile) return;

    this.uploadingAvatar = true;
    this.avatarMsg = '';
    this.avatarError = false;
    this.cdr.detectChanges();

    try {
      const publicUrl = await uploadUserAvatar(
        this.supabaseService.client,
        this.profile.id,
        file
      );
      this.profile = { ...this.profile, avatar_url: publicUrl } as UserProfile;
      await this.supabaseService.refreshProfile();
      this.avatarMsg = 'Foto de perfil actualizada y comprimida.';
    } catch (err: any) {
      this.avatarError = true;
      this.avatarMsg = err?.message || 'No se pudo subir la foto.';
    } finally {
      this.uploadingAvatar = false;
      this.cdr.detectChanges();
    }
  }

  async loadLoyalty(profile: UserProfile) {
    const { data: existingRewards } = await this.supabaseService.client
      .from('loyalty_rewards')
      .select('*')
      .eq('client_id', profile.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1);

    if (existingRewards && existingRewards.length > 0) {
      this.activeReward = existingRewards[0];
      return;
    }

    if ((profile.completed_cuts || 0) >= 5) {
      const code = 'RN-' + Math.random().toString(36).substring(2, 8).toUpperCase();
      const { data: created } = await this.supabaseService.client
        .from('loyalty_rewards')
        .insert({
          client_id: profile.id,
          redeem_code: code,
          status: 'active',
        })
        .select()
        .single();

      this.activeReward = created || null;
    } else {
      this.activeReward = null;
    }
  }

  async saveProfile() {
    if (!this.profile) return;

    const cleanFirst = this.firstName.trim();
    const cleanLast = this.lastName.trim();
    const cleanPhone = this.phone.trim();

    this.saveMsg = '';
    this.saveError = false;

    if (!cleanFirst || !cleanLast) {
      this.saveError = true;
      this.saveMsg = 'Escribe tu nombre y apellidos para guardar tu perfil.';
      this.cdr.detectChanges();
      return;
    }

    const fullName = `${cleanFirst} ${cleanLast}`.trim();
    this.saving = true;
    this.cdr.detectChanges();

    const { error } = await this.supabaseService.client
      .from('profiles')
      .update({
        full_name: fullName,
        phone: cleanPhone || null,
      })
      .eq('id', this.profile.id);

    if (error) {
      this.saveError = true;
      this.saveMsg = 'No se pudo guardar el perfil: ' + error.message;
    } else {
      this.saveError = false;
      this.saveMsg = '¡Perfil actualizado! Ya se usará tu nombre y teléfono en la barbería.';
      await this.supabaseService.refreshProfile();
    }

    this.saving = false;
    this.cdr.detectChanges();
  }
}