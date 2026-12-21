import { Component, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SupabaseService, UserProfile } from '../../services/supabase';
import { Html5Qrcode } from 'html5-qrcode';

export interface AdminAppointment {
  id: string;
  client_id: string | null;
  guest_name?: string | null;
  barber_type: 'owner' | 'apprentice';
  service_id: number;
  appointment_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show';
  price_charged: number;
  services?: { name: string; duration_minutes: number };
  profiles?: { full_name: string; email?: string; phone?: string; completed_cuts?: number; avatar_url?: string | null };
}

export interface AdminClientItem {
  id: string;
  full_name: string;
  email?: string;
  phone?: string;
  role: string;
  completed_cuts: number;
  avatar_url?: string | null;
  has_free_reward: boolean;
  active_codes: string[];
  redeemed_count: number;
}

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin.html',
})
export class Admin implements OnInit, OnDestroy {
  profile: UserProfile | null = null;
  appointments: AdminAppointment[] = [];
  services: Array<{ id: number; name: string; owner_price: number; apprentice_price: number; duration_minutes: number }> = [];
  selectedDate = '';
  loading = true;

  // Pestañas móviles del panel admin
  activeAdminTab: 'agenda' | 'walkin' | 'qr' | 'clients' = 'agenda';

  // Grilla de 12h AM/PM (Lun-Sáb 10 AM - 9 PM · Dom 7 AM - 3 PM · Comida 4-5 PM)
  readonly timeSlots: string[] = [
    '07:00', '08:00', '09:00', '10:00', '11:00', '12:00',
    '13:00', '14:00', '15:00', '16:00', '17:00', '18:00',
    '19:00', '20:00',
  ];

  // Confirmación inline en fila para "Completar", "No llegó" y "Eliminar"
  pendingConfirm: { apptId: string; status: 'completed' | 'no_show' } | null = null;
  pendingDeleteId: string | null = null;
  updatingStatusId: string | null = null;

  // Venta de Registro Rápido (Clientes sin cita)
  walkInBarber: 'owner' | 'apprentice' = 'owner';
  walkInServiceId: number | null = null;
  walkInClientName = '';
  walkInStartTime = '';
  walkInPrice: number | null = null;
  walkInMsg = '';
  walkInError = false;
  submittingWalkIn = false;

  // Escáner QR / Canje de lealtad
  qrInput = '';
  qrFeedback = '';
  qrError = false;
  scannerActive = false;
  scannerBusy = false;
  private html5QrCode: Html5Qrcode | null = null;

  // Buscador de clientes y promociones (máx 10 al azar, sin acumular)
  clients: AdminClientItem[] = [];
  loadingClients = false;
  clientSearch = '';
  selectedClient: AdminClientItem | null = null;

  constructor(
    private supabaseService: SupabaseService,
    private cdr: ChangeDetectorRef
  ) {}

  getFormattedDateLabel(): string {
    if (!this.selectedDate) return '';
    const [year, month, day] = this.selectedDate.split('-').map(Number);
    if (!year || !month || !day) return this.selectedDate;
    const dateObj = new Date(year, month - 1, day);
    const formatted = new Intl.DateTimeFormat('es-MX', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dateObj);
    return formatted.replace(/^\w/, (c) => c.toUpperCase());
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

  formatAppointmentTime(startTime: string): string {
    if (!startTime) return '';
    return this.formatSlot12h(startTime.slice(0, 5));
  }

  async ngOnInit() {
    const now = new Date();
    this.selectedDate = this.formatDateIso(now);

    this.supabaseService.currentProfile$.subscribe(async (p) => {
      this.profile = p;
      this.cdr.detectChanges();
    });

    await this.loadServices();
    await this.loadAppointments();
    await this.loadClientsDirectory();
  }

  async ngOnDestroy() {
    await this.stopScanner();
  }

  isLunchSlot(slot: string): boolean {
    return slot === '16:00';
  }

  getSlotAppointment(slot: string, barberType: 'owner' | 'apprentice'): AdminAppointment | undefined {
    return this.appointments.find(
      (a) =>
        a.barber_type === barberType &&
        a.status !== 'cancelled' &&
        a.start_time?.slice(0, 5) === slot
    );
  }

  openWalkInAtSlot(slot: string, barberType: 'owner' | 'apprentice') {
    this.walkInBarber = barberType;
    this.walkInStartTime = slot;
    this.updateWalkInPrice();
    this.walkInMsg = `Horario ${this.formatSlot12h(slot)} (${barberType === 'owner' ? 'Titular' : 'Aprendiz'}) listo para registro rápido.`;
    this.walkInError = false;
    this.activeAdminTab = 'walkin';
    this.cdr.detectChanges();
  }

  getServicePrice(serviceId: number | null, barberType: 'owner' | 'apprentice'): number {
    const srv = this.services.find((s) => s.id === Number(serviceId));
    if (!srv) return 0;
    const raw = barberType === 'owner' ? srv.owner_price : srv.apprentice_price;
    return Number(raw || 0);
  }

  async loadServices() {
    const { data, error } = await this.supabaseService.client
      .from('services')
      .select('id, name, owner_price, apprentice_price, duration_minutes')
      .eq('is_active', true)
      .order('id', { ascending: true });

    if (error) {
      console.error('Error cargando servicios:', error);
      return;
    }

    if (data && data.length > 0) {
      this.services = data;
      if (!this.walkInServiceId) {
        this.walkInServiceId = data[0].id;
      }
      this.updateWalkInPrice();
      this.cdr.detectChanges();
    }
  }

  updateWalkInPrice() {
    if (this.walkInServiceId == null) {
      this.walkInPrice = null;
      return;
    }
    this.walkInPrice = this.getServicePrice(this.walkInServiceId, this.walkInBarber);
  }

  private formatDateIso(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  async loadAppointments() {
    this.loading = true;
    this.pendingConfirm = null;
    this.pendingDeleteId = null;
    this.cdr.detectChanges();

    const { data: rows, error } = await this.supabaseService.client
      .from('appointments')
      .select('*, services(name, duration_minutes)')
      .eq('appointment_date', this.selectedDate)
      .order('start_time', { ascending: true });

    if (error) {
      console.error('Error cargando registros del día:', error);
      this.appointments = [];
      this.loading = false;
      this.cdr.detectChanges();
      return;
    }

    const raw = dataRowsOrEmpty(rows);
    const clientIds = Array.from(new Set(raw.map((r: any) => r.client_id).filter((id: any) => id != null)));

    let profileMap = new Map<string, any>();
    if (clientIds.length > 0) {
      const { data: profilesData } = await this.supabaseService.client
        .from('profiles')
        .select('id, full_name, email, phone, completed_cuts, avatar_url')
        .in('id', clientIds);

      if (profilesData) {
        profileMap = new Map(profilesData.map((p: any) => [p.id, p]));
      }
    }

    this.appointments = raw.map((r: any) => ({
      ...r,
      profiles: r.client_id ? profileMap.get(r.client_id) || undefined : undefined,
    }));

    this.loading = false;
    this.cdr.detectChanges();
  }

  private pickRandomTen<T>(items: T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, 10);
  }

  getClientInitials(name?: string | null): string {
    const clean = (name || 'C').trim();
    const parts = clean.split(/\s+/);
    return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'C';
  }

  async loadClientsDirectory() {
    this.loadingClients = true;
    this.cdr.detectChanges();

    try {
      const { data: profilesData, error: profilesError } = await this.supabaseService.client
        .from('profiles')
        .select('id, full_name, email, phone, role, completed_cuts, avatar_url')
        .limit(200);

      if (profilesError) throw profilesError;

      const { data: rewardsData, error: rewardsError } = await this.supabaseService.client
        .from('loyalty_rewards')
        .select('client_id, redeem_code, status');

      if (rewardsError) {
        console.error('Error cargando loyalty_rewards:', rewardsError);
      }

      const rewardsByClient = new Map<string, { activeCodes: string[]; redeemedCount: number }>();
      for (const entry of rewardsData || []) {
        const current = rewardsByClient.get(entry.client_id) || { activeCodes: [], redeemedCount: 0 };
        if (entry.status === 'active') {
          current.activeCodes.push(entry.redeem_code);
        } else if (entry.status === 'redeemed') {
          current.redeemedCount += 1;
        }
        rewardsByClient.set(entry.client_id, current);
      }

      const clientProfiles = (profilesData || []).filter((p: any) => p.role !== 'admin' && p.role !== 'barber');
      const randomTen = this.pickRandomTen(clientProfiles);

      this.clients = randomTen.map((p: any) => {
        const rewardInfo = rewardsByClient.get(p.id) || { activeCodes: [], redeemedCount: 0 };
        const completedCuts = Number(p.completed_cuts || 0);
        return {
          id: p.id,
          full_name: p.full_name || 'Sin nombre',
          email: p.email || '',
          phone: p.phone || '',
          role: p.role || 'client',
          completed_cuts: completedCuts,
          avatar_url: p.avatar_url || null,
          has_free_reward: rewardInfo.activeCodes.length > 0 || completedCuts >= 5,
          active_codes: rewardInfo.activeCodes,
          redeemed_count: rewardInfo.redeemedCount,
        };
      });

      if (this.selectedClient) {
        this.selectedClient = this.clients.find((c) => c.id === this.selectedClient!.id) || null;
      }
    } catch (err) {
      console.error('Error cargando directorio de clientes:', err);
    } finally {
      this.loadingClients = false;
      this.cdr.detectChanges();
    }
  }

  getFilteredClients(): AdminClientItem[] {
    const q = this.clientSearch.trim().toLowerCase();
    const list = !q
      ? this.clients
      : this.clients.filter(
          (c) =>
            (c.full_name || '').toLowerCase().includes(q) ||
            (c.email || '').toLowerCase().includes(q) ||
            (c.phone || '').toLowerCase().includes(q) ||
            c.active_codes.some((code) => code.toLowerCase().includes(q))
        );
    return list.slice(0, 10);
  }

  selectClientForQr(client: AdminClientItem) {
    this.selectedClient = client;
    this.qrInput = client.active_codes[0] || '';
    this.qrFeedback = '';
    this.qrError = false;
    this.activeAdminTab = 'qr';
    this.cdr.detectChanges();
  }

  get completedTodayCount(): number {
    return this.appointments.filter((a) => a.status === 'completed').length;
  }

  get scheduledTodayCount(): number {
    return this.appointments.filter((a) => a.status === 'scheduled').length;
  }

  get revenueToday(): number {
    return this.appointments
      .filter((a) => a.status === 'completed')
      .reduce((acc, a) => acc + Number(a.price_charged || 0), 0);
  }

  askConfirm(appt: AdminAppointment, status: 'completed' | 'no_show') {
    this.pendingConfirm = { apptId: appt.id, status };
    this.pendingDeleteId = null;
  }

  cancelConfirm() {
    this.pendingConfirm = null;
  }

  async confirmPendingAction() {
    if (!this.pendingConfirm || this.updatingStatusId) return;
    const { apptId, status } = this.pendingConfirm;
    const appt = this.appointments.find((a) => a.id === apptId);
    this.pendingConfirm = null;
    if (!appt) return;
    await this.updateStatus(appt, status);
  }

  askDelete(apptId: string) {
    this.pendingDeleteId = apptId;
    this.pendingConfirm = null;
  }

  cancelDelete() {
    this.pendingDeleteId = null;
  }

  async confirmDelete(apptId: string) {
    if (this.updatingStatusId) return;
    this.pendingDeleteId = null;
    await this.deleteAppointment(apptId);
  }

  async registerWalkIn() {
    const clientName = this.walkInClientName.trim();
    this.walkInMsg = '';
    this.walkInError = false;

    if (!clientName) {
      this.walkInError = true;
      this.walkInMsg = 'Escribe el nombre o referencia del cliente antes de registrar el corte.';
      this.cdr.detectChanges();
      return;
    }

    if (this.walkInServiceId == null || this.walkInPrice == null || Number(this.walkInPrice) <= 0) {
      this.walkInError = true;
      this.walkInMsg = 'Selecciona un servicio y un cobro válido mayor a $0.';
      this.cdr.detectChanges();
      return;
    }

    this.submittingWalkIn = true;
    this.cdr.detectChanges();

    const now = new Date();
    const startTime = this.walkInStartTime
      ? `${this.walkInStartTime}:00`
      : `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:00`;
    const endHour = Math.min(23, Number(startTime.slice(0, 2)) + 1);
    const endTime = `${String(endHour).padStart(2, '0')}:${startTime.slice(3, 8)}`;

    const { error } = await this.supabaseService.client.from('appointments').insert({
      client_id: null,
      guest_name: clientName,
      barber_type: this.walkInBarber,
      service_id: Number(this.walkInServiceId),
      appointment_date: this.selectedDate,
      start_time: startTime,
      end_time: endTime,
      status: 'completed',
      price_charged: Number(this.walkInPrice),
    });

    if (error) {
      console.error('Error registrando walk-in:', error);
      this.walkInError = true;
      this.walkInMsg = `Error al registrar: ${error.message}`;
    } else {
      this.walkInError = false;
      this.walkInMsg = `Corte de "${clientName}" registrado en la bandeja del día.`;
      this.walkInClientName = '';
      this.walkInStartTime = '';
      await this.loadAppointments();
    }

    this.submittingWalkIn = false;
    this.cdr.detectChanges();
  }

  async updateStatus(appt: AdminAppointment, newStatus: 'completed' | 'cancelled' | 'no_show') {
    this.updatingStatusId = appt.id;
    this.cdr.detectChanges();

    const { error } = await this.supabaseService.client
      .from('appointments')
      .update({ status: newStatus })
      .eq('id', appt.id);

    if (error) {
      console.error('Error actualizando estado:', error);
      this.updatingStatusId = null;
      this.cdr.detectChanges();
      return;
    }

    if (newStatus === 'completed' && appt.status !== 'completed' && appt.client_id) {
      const currentCuts = Number(appt.profiles?.completed_cuts || 0);
      await this.supabaseService.client
        .from('profiles')
        .update({ completed_cuts: currentCuts + 1 })
        .eq('id', appt.client_id);
      await this.loadClientsDirectory();
    }

    this.updatingStatusId = null;
    await this.loadAppointments();
  }

  async deleteAppointment(apptId: string) {
    this.updatingStatusId = apptId;
    this.cdr.detectChanges();

    const { error } = await this.supabaseService.client
      .from('appointments')
      .delete()
      .eq('id', apptId);

    if (error) {
      console.error('Error al eliminar registro:', error);
    }

    this.updatingStatusId = null;
    await this.loadAppointments();
  }

  async toggleScanner() {
    if (this.scannerActive) {
      await this.stopScanner();
      return;
    }
    await this.startScanner();
  }

  async startScanner() {
    if (this.scannerBusy) return;
    this.scannerBusy = true;
    this.qrFeedback = '';
    this.qrError = false;
    this.scannerActive = true;
    this.cdr.detectChanges();

    setTimeout(async () => {
      try {
        this.html5QrCode = new Html5Qrcode('qr-reader');
        await this.html5QrCode.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          async (decodedText) => {
            this.qrInput = decodedText.trim().toUpperCase();
            await this.stopScanner();
            await this.redeemQrCode(this.qrInput);
          },
          () => {}
        );
      } catch {
        this.qrError = true;
        this.qrFeedback = 'No se pudo abrir la cámara. Puedes escribir el código manualmente.';
        this.scannerActive = false;
      } finally {
        this.scannerBusy = false;
        this.cdr.detectChanges();
      }
    }, 100);
  }

  async stopScanner() {
    if (this.html5QrCode && this.scannerActive) {
      try {
        await this.html5QrCode.stop();
        await this.html5QrCode.clear();
      } catch {}
    }
    this.html5QrCode = null;
    this.scannerActive = false;
    this.cdr.detectChanges();
  }

  async redeemQrCode(rawCode: string) {
    const code = (rawCode || '').trim().toUpperCase();
    if (!code) return;

    this.qrFeedback = '';
    this.qrError = false;

    const { data: reward, error } = await this.supabaseService.client
      .from('loyalty_rewards')
      .select('*')
      .eq('redeem_code', code)
      .single();

    if (error || !reward) {
      this.qrError = true;
      this.qrFeedback = `Código "${code}" no encontrado.`;
      this.cdr.detectChanges();
      return;
    }

    if (reward.status === 'redeemed') {
      this.qrError = true;
      this.qrFeedback = `El código "${code}" YA FUE CANJEADO anteriormente.`;
      this.cdr.detectChanges();
      return;
    }

    await this.supabaseService.client
      .from('loyalty_rewards')
      .update({ status: 'redeemed', redeemed_at: new Date().toISOString() })
      .eq('id', reward.id);

    await this.supabaseService.client
      .from('profiles')
      .update({ completed_cuts: 0 })
      .eq('id', reward.client_id);

    this.qrError = false;
    this.qrFeedback = `¡Corte GRATIS canjeado! El contador del cliente volvió a 0.`;
    await this.loadClientsDirectory();
    this.cdr.detectChanges();
  }
}

function dataRowsOrEmpty(rows: any[] | null | undefined): any[] {
  return Array.isArray(rows) ? rows : [];
}