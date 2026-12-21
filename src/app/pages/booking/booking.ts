import { Component, ChangeDetectorRef, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SupabaseService, UserProfile } from '../../services/supabase';
import { ServiceItem } from '../home/home';
import { QRCodeComponent } from 'angularx-qrcode';

export interface AppointmentItem {
  id: string;
  client_id: string;
  barber_type: 'owner' | 'apprentice';
  service_id: number;
  appointment_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show';
  price_charged: number;
  services?: { name: string; duration_minutes: number };
}

export interface LoyaltyReward {
  id: string;
  client_id: string;
  redeem_code: string;
  status: 'active' | 'redeemed';
  created_at: string;
}

interface BusyRange {
  start: number;
  end: number;
  status: string;
}

@Component({
  selector: 'app-booking',
  standalone: true,
  imports: [CommonModule, FormsModule, QRCodeComponent],
  templateUrl: './booking.html',
})
export class Booking implements OnInit {
  profile: UserProfile | null = null;
  services: ServiceItem[] = [];
  myAppointments: AppointmentItem[] = [];
  activeReward: LoyaltyReward | null = null;

  // Fecha visible arriba del horario
  selectedDate = '';

  // Estado del modal de reserva
  bookingModalOpen = false;
  selectedBarber: 'owner' | 'apprentice' = 'owner';
  selectedServiceId: number | null = null;
  selectedTime = '';

  // Ocupación por silla para la tabla de 2 columnas
  ownerBusyRanges: BusyRange[] = [];
  apprenticeBusyRanges: BusyRange[] = [];

  loadingSlots = false;
  submitting = false;
  feedbackMsg = '';
  feedbackError = false;

  minDate = '';

  readonly timeSlots: string[] = [
    '07:00', '08:00', '09:00', '10:00', '11:00', '12:00',
    '13:00', '14:00', '15:00', '16:00', '17:00', '18:00',
    '19:00', '20:00',
  ];

  constructor(
    private supabaseService: SupabaseService,
    private cdr: ChangeDetectorRef
  ) {}

  async ngOnInit() {
    const now = new Date();
    this.minDate = this.formatDateIso(now);
    this.selectedDate = this.minDate;

    await this.loadServices();

    this.supabaseService.currentProfile$.subscribe(async (p) => {
      this.profile = p;
      if (p) {
        await this.checkAndAwardLoyalty(p);
        await this.loadMyAppointments(p.id);
      }
      this.cdr.detectChanges();
    });

    await this.loadDayGrid();
  }

  private formatDateIso(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  get selectedService(): ServiceItem | undefined {
    return this.services.find((s) => s.id === Number(this.selectedServiceId));
  }

  get selectedServicePrice(): number {
    const srv = this.selectedService;
    if (!srv) return 0;
    return Number(this.selectedBarber === 'owner' ? srv.owner_price : srv.apprentice_price || 0);
  }

  formatSlot12h(slot: string): string {
    if (!slot) return '';
    const [hourStr, minStr = '00'] = slot.split(':');
    const hour24 = Number(hourStr);
    if (Number.isNaN(hour24)) return slot;
    const period = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    return `${hour12}:${minStr.slice(0, 2)} ${period}`;
  }

  formatApptDateTime(appt: AppointmentItem): string {
    const hora = appt?.start_time ? this.formatSlot12h(appt.start_time.slice(0, 5)) : '';
    return hora ? `${appt.appointment_date} · ${hora}` : appt.appointment_date;
  }

  isLunchSlot(slot: string): boolean {
    return slot === '16:00';
  }

  isSlotWithinOperatingHours(slot: string): boolean {
    if (!this.selectedDate) return false;
    const [y, m, d] = this.selectedDate.split('-').map(Number);
    const dayOfWeek = new Date(y, m - 1, d).getDay();

    const openMin = dayOfWeek === 0 ? 7 * 60 : 10 * 60;
    const closeMin = dayOfWeek === 0 ? 15 * 60 : 21 * 60;
    const startMin = this.timeToMinutes(slot);
    const duration = Number(this.selectedService?.duration_minutes || 60);

    if (this.isLunchSlot(slot)) return false;
    return startMin >= openMin && startMin + duration <= closeMin;
  }

  getSlotState(slot: string, barber: 'owner' | 'apprentice'): 'free' | 'busy' | 'closed' {
    if (this.isLunchSlot(slot) || !this.isSlotWithinOperatingHours(slot)) {
      return 'closed';
    }

    const startMin = this.timeToMinutes(slot);
    const duration = Number(this.selectedService?.duration_minutes || 60);
    const endMin = startMin + duration;

    const now = new Date();
    const isToday = this.selectedDate === this.formatDateIso(now);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (isToday && startMin <= nowMin) {
      return 'busy';
    }

    const ranges = barber === 'owner' ? this.ownerBusyRanges : this.apprenticeBusyRanges;
    const overlaps = ranges.some((r) => startMin < r.end && endMin > r.start);
    return overlaps ? 'busy' : 'free';
  }

  openBookingModalAtSlot(slot: string, barber: 'owner' | 'apprentice') {
    if (this.getSlotState(slot, barber) !== 'free') return;
    this.selectedBarber = barber;
    this.selectedTime = slot;
    if (!this.selectedServiceId && this.services.length > 0) {
      this.selectedServiceId = this.services[0].id;
    }
    this.feedbackMsg = '';
    this.feedbackError = false;
    this.bookingModalOpen = true;
    this.cdr.detectChanges();
  }

  closeBookingModal() {
    if (this.submitting) return;
    this.bookingModalOpen = false;
    this.feedbackMsg = '';
    this.feedbackError = false;
    this.cdr.detectChanges();
  }

  async onModalBarberChange(newBarber: 'owner' | 'apprentice') {
    if (this.selectedBarber === newBarber) return;
    this.selectedBarber = newBarber;
    this.feedbackMsg = '';
    this.feedbackError = false;

    if (this.selectedTime && this.getSlotState(this.selectedTime, newBarber) !== 'free') {
      this.selectedTime = '';
      this.feedbackError = true;
      this.feedbackMsg = 'Ese horario ya está ocupado en esta silla. Cierra o elige otra hora libre en la tabla.';
    }
    this.cdr.detectChanges();
  }

  async loadServices() {
    const { data, error } = await this.supabaseService.client
      .from('services')
      .select('*')
      .eq('is_active', true)
      .order('id', { ascending: true });

    if (!error && data && data.length > 0) {
      this.services = data;
      if (!this.selectedServiceId) {
        this.selectedServiceId = data[0].id;
      }
    }
  }

  async checkAndAwardLoyalty(p: UserProfile) {
    const { data: existingRewards } = await this.supabaseService.client
      .from('loyalty_rewards')
      .select('*')
      .eq('client_id', p.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false });

    if (existingRewards && existingRewards.length > 0) {
      this.activeReward = existingRewards[0];
      return;
    }

    if ((p.completed_cuts || 0) >= 5) {
      const code = 'RN-' + Math.random().toString(36).substring(2, 8).toUpperCase();
      const { data: created } = await this.supabaseService.client
        .from('loyalty_rewards')
        .insert({
          client_id: p.id,
          redeem_code: code,
          status: 'active',
        })
        .select('*')
        .single();

      if (created) {
        this.activeReward = created;
      }
    }
  }

  async loadMyAppointments(clientId: string) {
    const { data, error } = await this.supabaseService.client
      .from('appointments')
      .select('*, services(name, duration_minutes)')
      .eq('client_id', clientId)
      .order('appointment_date', { ascending: false })
      .order('start_time', { ascending: false })
      .limit(15);

    if (!error && data) {
      this.myAppointments = data as AppointmentItem[];
    }
  }

  private timeToMinutes(timeStr: string): number {
    const [h, m] = timeStr.split(':').map(Number);
    return h * 60 + (m || 0);
  }

  private minutesToTime(totalMinutes: number): string {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  async loadDayGrid() {
    this.loadingSlots = true;
    this.ownerBusyRanges = [];
    this.apprenticeBusyRanges = [];
    this.cdr.detectChanges();

    if (!this.selectedDate) {
      this.loadingSlots = false;
      this.cdr.detectChanges();
      return;
    }

    const { data: rows } = await this.supabaseService.client
      .from('appointments')
      .select('barber_type, start_time, end_time, status')
      .eq('appointment_date', this.selectedDate)
      .neq('status', 'cancelled');

    const owner: BusyRange[] = [];
    const apprentice: BusyRange[] = [];

    for (const r of rows || []) {
      const range: BusyRange = {
        start: this.timeToMinutes(String(r.start_time).slice(0, 5)),
        end: this.timeToMinutes(String(r.end_time || r.start_time).slice(0, 5)),
        status: r.status,
      };
      if (r.barber_type === 'apprentice') {
        apprentice.push(range);
      } else {
        owner.push(range);
      }
    }

    this.ownerBusyRanges = owner;
    this.apprenticeBusyRanges = apprentice;

    if (this.bookingModalOpen && this.selectedTime) {
      if (this.getSlotState(this.selectedTime, this.selectedBarber) !== 'free') {
        this.selectedTime = '';
      }
    }

    this.loadingSlots = false;
    this.cdr.detectChanges();
  }

  async confirmBooking() {
    if (!this.profile || !this.selectedService || !this.selectedDate || !this.selectedTime) {
      this.feedbackError = true;
      this.feedbackMsg = 'Selecciona servicio, fecha y un espacio libre en la tabla.';
      this.cdr.detectChanges();
      return;
    }

    if (this.getSlotState(this.selectedTime, this.selectedBarber) !== 'free') {
      this.feedbackError = true;
      this.feedbackMsg = 'Ese espacio ya se ocupó. Elige otro en la tabla.';
      this.cdr.detectChanges();
      return;
    }

    this.submitting = true;
    this.feedbackMsg = '';
    this.feedbackError = false;
    this.cdr.detectChanges();

    const startMin = this.timeToMinutes(this.selectedTime);
    const duration = Number(this.selectedService.duration_minutes || 60);
    const endTime = `${this.minutesToTime(startMin + duration)}:00`;
    const startTime = `${this.selectedTime}:00`;

    const { error } = await this.supabaseService.client.from('appointments').insert({
      client_id: this.profile.id,
      barber_type: this.selectedBarber,
      service_id: Number(this.selectedService.id),
      appointment_date: this.selectedDate,
      start_time: startTime,
      end_time: endTime,
      status: 'scheduled',
      price_charged: this.selectedServicePrice,
    });

    if (error) {
      this.feedbackError = true;
      this.feedbackMsg = `No se pudo agendar la cita: ${error.message}`;
    } else {
      this.feedbackError = false;
      this.feedbackMsg = `Cita agendada para ${this.selectedDate} a las ${this.formatSlot12h(this.selectedTime)}.`;
      this.selectedTime = '';
      this.bookingModalOpen = false;
      await this.loadMyAppointments(this.profile.id);
      await this.loadDayGrid();
    }

    this.submitting = false;
    this.cdr.detectChanges();
  }

  async cancelAppointment(apptId: string) {
    if (!this.profile) return;

    const { error } = await this.supabaseService.client
      .from('appointments')
      .update({ status: 'cancelled' })
      .eq('id', apptId);

    if (!error) {
      await this.loadMyAppointments(this.profile.id);
      await this.loadDayGrid();
      this.cdr.detectChanges();
    }
  }
}