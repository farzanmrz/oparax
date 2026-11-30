export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15";
  };
  public: {
    Tables: {
      accounts: {
        Row: {
          created_at: string;
          memory: Json;
          memory_done_at: string | null;
          memory_version: number;
          rocketreach_secret_id: string | null;
          rocketreach_state: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          memory?: Json;
          memory_done_at?: string | null;
          memory_version?: number;
          rocketreach_secret_id?: string | null;
          rocketreach_state?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          memory?: Json;
          memory_done_at?: string | null;
          memory_version?: number;
          rocketreach_secret_id?: string | null;
          rocketreach_state?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_sessions: {
        Row: {
          bot_id: string | null;
          created_at: string;
          follow_up_id: string | null;
          id: string;
          mode: string;
          runtime: string;
          seeded: boolean;
          session_id: string;
          user_id: string;
        };
        Insert: {
          bot_id?: string | null;
          created_at?: string;
          follow_up_id?: string | null;
          id?: string;
          mode: string;
          runtime: string;
          seeded?: boolean;
          session_id: string;
          user_id: string;
        };
        Update: {
          bot_id?: string | null;
          created_at?: string;
          follow_up_id?: string | null;
          id?: string;
          mode?: string;
          runtime?: string;
          seeded?: boolean;
          session_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agent_sessions_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
        ];
      };
      bot_skills: {
        Row: {
          bot_id: string;
          skill_id: string;
          user_id: string;
        };
        Insert: {
          bot_id: string;
          skill_id: string;
          user_id: string;
        };
        Update: {
          bot_id?: string;
          skill_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bot_skills_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bot_skills_skill_id_fkey";
            columns: ["skill_id"];
            isOneToOne: false;
            referencedRelation: "skills";
            referencedColumns: ["id"];
          },
        ];
      };
      bots: {
        Row: {
          created_at: string;
          deleting_at: string | null;
          email_address: string | null;
          email_local: string | null;
          id: string;
          inbox_claimed_at: string | null;
          inbox_display_name: string | null;
          inbox_id: string | null;
          inbox_state: string;
          instructions: string;
          mail_account_id: string | null;
          name: string;
          open_interactions: Json;
          sender_name: string | null;
          setup_state: string;
          state: string;
          state_line: string;
          tone: string;
          trust: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          deleting_at?: string | null;
          email_address?: string | null;
          email_local?: string | null;
          id?: string;
          inbox_claimed_at?: string | null;
          inbox_display_name?: string | null;
          inbox_id?: string | null;
          inbox_state?: string;
          instructions?: string;
          mail_account_id?: string | null;
          name: string;
          open_interactions?: Json;
          sender_name?: string | null;
          setup_state?: string;
          state?: string;
          state_line?: string;
          tone: string;
          trust?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          deleting_at?: string | null;
          email_address?: string | null;
          email_local?: string | null;
          id?: string;
          inbox_claimed_at?: string | null;
          inbox_display_name?: string | null;
          inbox_id?: string | null;
          inbox_state?: string;
          instructions?: string;
          mail_account_id?: string | null;
          name?: string;
          open_interactions?: Json;
          sender_name?: string | null;
          setup_state?: string;
          state?: string;
          state_line?: string;
          tone?: string;
          trust?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bots_mail_account_id_fkey";
            columns: ["mail_account_id"];
            isOneToOne: false;
            referencedRelation: "mail_accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      chat_messages: {
        Row: {
          bot_id: string | null;
          created_at: string;
          id: number;
          role: string;
          session_id: string;
          text: string;
          turn_id: string;
          user_id: string;
        };
        Insert: {
          bot_id?: string | null;
          created_at?: string;
          id?: never;
          role: string;
          session_id: string;
          text: string;
          turn_id: string;
          user_id: string;
        };
        Update: {
          bot_id?: string | null;
          created_at?: string;
          id?: never;
          role?: string;
          session_id?: string;
          text?: string;
          turn_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "chat_messages_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
        ];
      };
      computers: {
        Row: {
          bot_id: string;
          driver: string;
          endpoint: string | null;
          epoch: number;
          filling: boolean;
          granted_until: string | null;
          last_active_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          bot_id: string;
          driver?: string;
          endpoint?: string | null;
          epoch?: number;
          filling?: boolean;
          granted_until?: string | null;
          last_active_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          bot_id?: string;
          driver?: string;
          endpoint?: string | null;
          epoch?: number;
          filling?: boolean;
          granted_until?: string | null;
          last_active_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "computers_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: true;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
        ];
      };
      emails: {
        Row: {
          attempt: string | null;
          body: string;
          bot_id: string;
          claimed_at: string | null;
          created_at: string;
          error: string | null;
          held: string | null;
          id: string;
          in_reply_to: string | null;
          kind: string;
          origin: string;
          person_id: string;
          provider_message_id: string | null;
          sent_at: string | null;
          status: string;
          subject: string;
          thread_id: string | null;
          to_address: string;
          updated_at: string;
          user_id: string;
          version: number;
        };
        Insert: {
          attempt?: string | null;
          body: string;
          bot_id: string;
          claimed_at?: string | null;
          created_at?: string;
          error?: string | null;
          held?: string | null;
          id?: string;
          in_reply_to?: string | null;
          kind: string;
          origin: string;
          person_id: string;
          provider_message_id?: string | null;
          sent_at?: string | null;
          status?: string;
          subject: string;
          thread_id?: string | null;
          to_address: string;
          updated_at?: string;
          user_id: string;
          version?: number;
        };
        Update: {
          attempt?: string | null;
          body?: string;
          bot_id?: string;
          claimed_at?: string | null;
          created_at?: string;
          error?: string | null;
          held?: string | null;
          id?: string;
          in_reply_to?: string | null;
          kind?: string;
          origin?: string;
          person_id?: string;
          provider_message_id?: string | null;
          sent_at?: string | null;
          status?: string;
          subject?: string;
          thread_id?: string | null;
          to_address?: string;
          updated_at?: string;
          user_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "emails_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "emails_person_id_fkey";
            columns: ["person_id"];
            isOneToOne: false;
            referencedRelation: "people";
            referencedColumns: ["id"];
          },
        ];
      };
      follow_ups: {
        Row: {
          attempts: number;
          bot_id: string;
          cancel_reason: string | null;
          claimed_until: string | null;
          created_at: string;
          due_at: string;
          email_id: string;
          follow_up_email_id: string | null;
          id: string;
          person_id: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          attempts?: number;
          bot_id: string;
          cancel_reason?: string | null;
          claimed_until?: string | null;
          created_at?: string;
          due_at: string;
          email_id: string;
          follow_up_email_id?: string | null;
          id?: string;
          person_id: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          bot_id?: string;
          cancel_reason?: string | null;
          claimed_until?: string | null;
          created_at?: string;
          due_at?: string;
          email_id?: string;
          follow_up_email_id?: string | null;
          id?: string;
          person_id?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "follow_ups_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "follow_ups_email_id_fkey";
            columns: ["email_id"];
            isOneToOne: true;
            referencedRelation: "emails";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "follow_ups_follow_up_email_id_fkey";
            columns: ["follow_up_email_id"];
            isOneToOne: false;
            referencedRelation: "emails";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "follow_ups_person_id_fkey";
            columns: ["person_id"];
            isOneToOne: false;
            referencedRelation: "people";
            referencedColumns: ["id"];
          },
        ];
      };
      inbound_messages: {
        Row: {
          bot_id: string;
          created_at: string;
          from_address: string;
          id: string;
          kind: string;
          person_id: string | null;
          received_at: string;
          ref: string;
          seen_at: string | null;
          subject: string;
          text: string;
          thread_id: string | null;
          user_id: string;
        };
        Insert: {
          bot_id: string;
          created_at?: string;
          from_address: string;
          id: string;
          kind: string;
          person_id?: string | null;
          received_at: string;
          ref?: string;
          seen_at?: string | null;
          subject?: string;
          text?: string;
          thread_id?: string | null;
          user_id: string;
        };
        Update: {
          bot_id?: string;
          created_at?: string;
          from_address?: string;
          id?: string;
          kind?: string;
          person_id?: string | null;
          received_at?: string;
          ref?: string;
          seen_at?: string | null;
          subject?: string;
          text?: string;
          thread_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inbound_messages_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inbound_messages_person_id_fkey";
            columns: ["person_id"];
            isOneToOne: false;
            referencedRelation: "people";
            referencedColumns: ["id"];
          },
        ];
      };
      mail_accounts: {
        Row: {
          address: string;
          created_at: string;
          id: string;
          provider: string;
          secret_id: string | null;
          state: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          id?: string;
          provider?: string;
          secret_id?: string | null;
          state?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          id?: string;
          provider?: string;
          secret_id?: string | null;
          state?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      page_reads: {
        Row: {
          bot_id: string;
          read_at: string;
          source: string;
          text: string;
          url: string;
        };
        Insert: {
          bot_id: string;
          read_at?: string;
          source: string;
          text: string;
          url: string;
        };
        Update: {
          bot_id?: string;
          read_at?: string;
          source?: string;
          text?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: "page_reads_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
        ];
      };
      people: {
        Row: {
          bot_id: string;
          company: string;
          created_at: string;
          email: string | null;
          email_source: string | null;
          email_state: string;
          evidence: Json;
          id: string;
          identity: string;
          lookup_claimed_at: string | null;
          lookup_ref: string | null;
          lookup_state: string;
          name: string;
          profile_url: string | null;
          role: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          bot_id: string;
          company: string;
          created_at?: string;
          email?: string | null;
          email_source?: string | null;
          email_state?: string;
          evidence: Json;
          id?: string;
          identity: string;
          lookup_claimed_at?: string | null;
          lookup_ref?: string | null;
          lookup_state?: string;
          name: string;
          profile_url?: string | null;
          role: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          bot_id?: string;
          company?: string;
          created_at?: string;
          email?: string | null;
          email_source?: string | null;
          email_state?: string;
          evidence?: Json;
          id?: string;
          identity?: string;
          lookup_claimed_at?: string | null;
          lookup_ref?: string | null;
          lookup_state?: string;
          name?: string;
          profile_url?: string | null;
          role?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "people_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
        ];
      };
      run_claims: {
        Row: {
          expires_at: string;
          job: string;
          run_id: string;
        };
        Insert: {
          expires_at: string;
          job: string;
          run_id: string;
        };
        Update: {
          expires_at?: string;
          job?: string;
          run_id?: string;
        };
        Relationships: [];
      };
      site_visits: {
        Row: {
          count: number;
          day: string;
          identity: string;
          site: string;
          user_id: string;
        };
        Insert: {
          count?: number;
          day: string;
          identity: string;
          site: string;
          user_id: string;
        };
        Update: {
          count?: number;
          day?: string;
          identity?: string;
          site?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      skills: {
        Row: {
          created_at: string;
          description: string;
          id: string;
          instructions: string;
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string;
          id?: string;
          instructions: string;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string;
          id?: string;
          instructions?: string;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      suppressed_addresses: {
        Row: {
          address: string;
          created_at: string;
          reason: string;
          user_id: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          reason: string;
          user_id: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          reason?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      usage_ledger: {
        Row: {
          basis: string;
          bot_id: string | null;
          created_at: string;
          day: string;
          external_id: string | null;
          id: number;
          kind: string;
          model: string | null;
          session_id: string | null;
          tokens_in: number | null;
          tokens_out: number | null;
          usd: number;
          user_id: string;
        };
        Insert: {
          basis: string;
          bot_id?: string | null;
          created_at?: string;
          day?: string;
          external_id?: string | null;
          id?: never;
          kind: string;
          model?: string | null;
          session_id?: string | null;
          tokens_in?: number | null;
          tokens_out?: number | null;
          usd: number;
          user_id: string;
        };
        Update: {
          basis?: string;
          bot_id?: string | null;
          created_at?: string;
          day?: string;
          external_id?: string | null;
          id?: never;
          kind?: string;
          model?: string | null;
          session_id?: string | null;
          tokens_in?: number | null;
          tokens_out?: number | null;
          usd?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      vault_grants: {
        Row: {
          bot_id: string;
          created_at: string;
          login_id: string;
          user_id: string;
        };
        Insert: {
          bot_id: string;
          created_at?: string;
          login_id: string;
          user_id: string;
        };
        Update: {
          bot_id?: string;
          created_at?: string;
          login_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "vault_grants_bot_id_fkey";
            columns: ["bot_id"];
            isOneToOne: false;
            referencedRelation: "bots";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "vault_grants_login_id_fkey";
            columns: ["login_id"];
            isOneToOne: false;
            referencedRelation: "vault_logins";
            referencedColumns: ["id"];
          },
        ];
      };
      vault_logins: {
        Row: {
          created_at: string;
          id: string;
          label: string;
          secret_id: string;
          site: string;
          updated_at: string;
          user_id: string;
          username: string;
          version: number;
        };
        Insert: {
          created_at?: string;
          id?: string;
          label: string;
          secret_id: string;
          site: string;
          updated_at?: string;
          user_id: string;
          username: string;
          version?: number;
        };
        Update: {
          created_at?: string;
          id?: string;
          label?: string;
          secret_id?: string;
          site?: string;
          updated_at?: string;
          user_id?: string;
          username?: string;
          version?: number;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      outreach_billing_bind: {
        Args: { live: boolean; stripe_customer: string; uid: string };
        Returns: Json;
      };
      outreach_billing_checkout: {
        Args: { live: boolean; nonce: string; session_id: string; uid: string };
        Returns: boolean;
      };
      outreach_billing_find: {
        Args: { live: boolean; stripe_customer: string };
        Returns: Json;
      };
      outreach_billing_read: {
        Args: { live: boolean; uid: string };
        Returns: Json;
      };
      outreach_billing_risk: {
        Args: {
          event_at: string;
          event_kind: string;
          live: boolean;
          stripe_event: string;
          sub_id: string;
          uid: string;
        };
        Returns: boolean;
      };
      outreach_billing_sync: {
        Args: { expected: number; live: boolean; snapshot: Json; uid: string };
        Returns: boolean;
      };
      outreach_model_usage_record: { Args: { entry: Json }; Returns: boolean };
      outreach_read: { Args: never; Returns: Json };
      outreach_ready: { Args: never; Returns: boolean };
      outreach_redeem_research_wake: {
        Args: {
          agent_id: string;
          batch_index: number;
          requested_at: string;
          token_hash: string;
          uid: string;
        };
        Returns: boolean;
      };
      outreach_save: {
        Args: { expected: number; next_data: Json };
        Returns: boolean;
      };
      outreach_signin_claim: { Args: { digest: string }; Returns: string };
      outreach_signin_finish: {
        Args: { digest: string; ok: boolean };
        Returns: undefined;
      };
      outreach_user_read: { Args: { uid: string }; Returns: Json };
      outreach_user_save: {
        Args: { expected: number; next_data: Json; uid: string };
        Returns: boolean;
      };
      outreach_wake_research: {
        Args: { agent_id: string; uid: string };
        Returns: number;
      };
      outreach_wake_research_page: {
        Args: {
          agent_id: string;
          batch_index: number;
          requested_at: string;
          uid: string;
        };
        Returns: number;
      };
      outreach_worker_batch: { Args: { batch_size: number }; Returns: string[] };
      sb_attach_mail_account: {
        Args: { p_account: string; p_bot: string; p_user: string };
        Returns: boolean;
      };
      sb_bump_site_visit: {
        Args: {
          p_identity: string;
          p_max: number;
          p_site: string;
          p_user: string;
        };
        Returns: boolean;
      };
      sb_cancel_follow_up: {
        Args: { p_person: string; p_reason: string; p_user: string };
        Returns: undefined;
      };
      sb_claim_email: {
        Args: {
          p_attempt: string;
          p_bot: string;
          p_daily_max: number;
          p_email: string;
          p_user: string;
          p_version: number;
        };
        Returns: string;
      };
      sb_claim_inbox_slot: {
        Args: { p_bot: string; p_max: number; p_user: string };
        Returns: boolean;
      };
      sb_claim_run: {
        Args: { p_job: string; p_run_id: string; p_ttl_seconds: number };
        Returns: boolean;
      };
      sb_clear_rocketreach: { Args: { p_user: string }; Returns: undefined };
      sb_delete_login: {
        Args: { p_id: string; p_user: string };
        Returns: undefined;
      };
      sb_disconnect_mail_account: {
        Args: { p_id: string; p_user: string };
        Returns: string;
      };
      sb_ensure_account: { Args: { p_user: string }; Returns: undefined };
      sb_finish_send: {
        Args: {
          p_attempt: string;
          p_email: string;
          p_follow_up_days: number;
          p_message_id: string;
          p_sent_at: string;
          p_thread_id: string;
        };
        Returns: undefined;
      };
      sb_ingest_message: {
        Args: {
          p_bot: string;
          p_from: string;
          p_id: string;
          p_kind: string;
          p_person: string;
          p_received_at: string;
          p_subject: string;
          p_text: string;
          p_thread_id: string;
          p_user: string;
        };
        Returns: string;
      };
      sb_move_control: {
        Args: { p_bot: string; p_epoch: number; p_to: string; p_user: string };
        Returns: number;
      };
      sb_release_run: {
        Args: { p_job: string; p_run_id: string };
        Returns: undefined;
      };
      sb_save_login: {
        Args: {
          p_id: string;
          p_label: string;
          p_password: string;
          p_site: string;
          p_user: string;
          p_username: string;
        };
        Returns: string;
      };
      sb_save_mail_account: {
        Args: { p_address: string; p_token: string; p_user: string };
        Returns: string;
      };
      sb_secret_read: { Args: { p_id: string }; Returns: string };
      sb_set_rocketreach: {
        Args: { p_key: string; p_user: string };
        Returns: undefined;
      };
      sb_slots_left: { Args: { p_max: number }; Returns: number };
      sb_spent_today: { Args: { p_user: string }; Returns: number };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
