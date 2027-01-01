export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      ai_import_candidates: {
        Row: {
          created_at: string
          created_by: string
          id: string
          organization_id: string
          payload: Json
          source_file_name: string
        }
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          organization_id: string
          payload: Json
          source_file_name?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          organization_id?: string
          payload?: Json
          source_file_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_import_candidates_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_import_provenance: {
        Row: {
          candidate_id: string
          organization_id: string
          report_id: string
          reviewed_at: string
          reviewed_by: string
          source: string
          source_file_name: string
          submitted_by: string | null
        }
        Insert: {
          candidate_id: string
          organization_id: string
          report_id: string
          reviewed_at?: string
          reviewed_by: string
          source?: string
          source_file_name?: string
          submitted_by?: string | null
        }
        Update: {
          candidate_id?: string
          organization_id?: string
          report_id?: string
          reviewed_at?: string
          reviewed_by?: string
          source?: string
          source_file_name?: string
          submitted_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_import_provenance_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_import_provenance_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: true
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          client_id: string
          created_at: string
          default_travel_cost_yen: number | null
          ghost_staff_id: string | null
          helper_id: string | null
          id: string
          round_trip_distance_km: number
          staff_id: string | null
        }
        Insert: {
          client_id: string
          created_at?: string
          default_travel_cost_yen?: number | null
          ghost_staff_id?: string | null
          helper_id?: string | null
          id?: string
          round_trip_distance_km?: number
          staff_id?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          default_travel_cost_yen?: number | null
          ghost_staff_id?: string | null
          helper_id?: string | null
          id?: string
          round_trip_distance_km?: number
          staff_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignments_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_ghost_staff_id_fkey"
            columns: ["ghost_staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_helper_id_fkey"
            columns: ["helper_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_archive_checkpoints: {
        Row: {
          destination: string
          last_created_at: string | null
          last_event_id: string | null
          updated_at: string
        }
        Insert: {
          destination: string
          last_created_at?: string | null
          last_event_id?: string | null
          updated_at?: string
        }
        Update: {
          destination?: string
          last_created_at?: string | null
          last_event_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      audit_events: {
        Row: {
          action_type: string
          actor_id: string | null
          chain_cutover_id: string | null
          chain_scope: string | null
          chain_sequence: number | null
          created_at: string
          details: Json
          event_hash: string | null
          event_id: string
          id: string
          integrity_version: number
          ip_hash: string | null
          organization_id: string | null
          outcome: string
          previous_hash: string | null
          reason: string | null
          request_id: string | null
          resource_id: string | null
          resource_type: string
          session_id: string | null
          user_agent: string | null
        }
        Insert: {
          action_type: string
          actor_id?: string | null
          chain_cutover_id?: string | null
          chain_scope?: string | null
          chain_sequence?: number | null
          created_at?: string
          details?: Json
          event_hash?: string | null
          event_id?: string
          id?: string
          integrity_version?: number
          ip_hash?: string | null
          organization_id?: string | null
          outcome?: string
          previous_hash?: string | null
          reason?: string | null
          request_id?: string | null
          resource_id?: string | null
          resource_type: string
          session_id?: string | null
          user_agent?: string | null
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          chain_cutover_id?: string | null
          chain_scope?: string | null
          chain_sequence?: number | null
          created_at?: string
          details?: Json
          event_hash?: string | null
          event_id?: string
          id?: string
          integrity_version?: number
          ip_hash?: string | null
          organization_id?: string | null
          outcome?: string
          previous_hash?: string | null
          reason?: string | null
          request_id?: string | null
          resource_id?: string | null
          resource_type?: string
          session_id?: string | null
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action_type: string
          actor_id: string | null
          created_at: string | null
          details: Json | null
          id: string
          organization_id: string | null
          target_resource: string | null
        }
        Insert: {
          action_type: string
          actor_id?: string | null
          created_at?: string | null
          details?: Json | null
          id?: string
          organization_id?: string | null
          target_resource?: string | null
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          created_at?: string | null
          details?: Json | null
          id?: string
          organization_id?: string | null
          target_resource?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey_profiles"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      backup_restore_tests: {
        Row: {
          achieved_rpo_minutes: number | null
          achieved_rto_minutes: number | null
          approved_by: string | null
          backup_reference: string
          environment: string
          expected_rpo_minutes: number
          expected_rto_minutes: number
          id: string
          integrity_verified: boolean
          notes: string | null
          performed_at: string
          result: string
        }
        Insert: {
          achieved_rpo_minutes?: number | null
          achieved_rto_minutes?: number | null
          approved_by?: string | null
          backup_reference: string
          environment: string
          expected_rpo_minutes: number
          expected_rto_minutes: number
          id?: string
          integrity_verified?: boolean
          notes?: string | null
          performed_at: string
          result: string
        }
        Update: {
          achieved_rpo_minutes?: number | null
          achieved_rto_minutes?: number | null
          approved_by?: string | null
          backup_reference?: string
          environment?: string
          expected_rpo_minutes?: number
          expected_rto_minutes?: number
          id?: string
          integrity_verified?: boolean
          notes?: string | null
          performed_at?: string
          result?: string
        }
        Relationships: [
          {
            foreignKeyName: "backup_restore_tests_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          archived_at: string | null
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          deletion_reason: string | null
          google_folder_id: string | null
          google_template_id: string | null
          id: string
          name: string
          organization_id: string
          retention_until: string | null
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          google_folder_id?: string | null
          google_template_id?: string | null
          id?: string
          name: string
          organization_id: string
          retention_until?: string | null
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          google_folder_id?: string | null
          google_template_id?: string | null
          id?: string
          name?: string
          organization_id?: string
          retention_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clients_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_evidence: {
        Row: {
          approved_by: string | null
          artifact_sha256: string
          artifact_uri: string
          collected_at: string
          control_id: string
          evidence_type: string
          id: string
          notes: string | null
          valid_until: string | null
        }
        Insert: {
          approved_by?: string | null
          artifact_sha256: string
          artifact_uri: string
          collected_at?: string
          control_id: string
          evidence_type: string
          id?: string
          notes?: string | null
          valid_until?: string | null
        }
        Update: {
          approved_by?: string | null
          artifact_sha256?: string
          artifact_uri?: string
          collected_at?: string
          control_id?: string
          evidence_type?: string
          id?: string
          notes?: string | null
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "compliance_evidence_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_risks: {
        Row: {
          accepted_until: string | null
          approved_by: string | null
          description: string
          due_at: string | null
          id: string
          impact: number
          likelihood: number
          owner_id: string | null
          reviewed_at: string
          risk_key: string
          status: string
          treatment: string
        }
        Insert: {
          accepted_until?: string | null
          approved_by?: string | null
          description: string
          due_at?: string | null
          id?: string
          impact: number
          likelihood: number
          owner_id?: string | null
          reviewed_at?: string
          risk_key: string
          status: string
          treatment: string
        }
        Update: {
          accepted_until?: string | null
          approved_by?: string | null
          description?: string
          due_at?: string | null
          id?: string
          impact?: number
          likelihood?: number
          owner_id?: string | null
          reviewed_at?: string
          risk_key?: string
          status?: string
          treatment?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_risks_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_risks_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      deletion_requests: {
        Row: {
          approved_by: string | null
          completed_at: string | null
          decided_at: string | null
          id: string
          organization_id: string
          reason: string
          requested_at: string
          requested_by: string | null
          resource_id: string
          resource_type: string
          status: string
        }
        Insert: {
          approved_by?: string | null
          completed_at?: string | null
          decided_at?: string | null
          id?: string
          organization_id: string
          reason: string
          requested_at?: string
          requested_by?: string | null
          resource_id: string
          resource_type: string
          status?: string
        }
        Update: {
          approved_by?: string | null
          completed_at?: string | null
          decided_at?: string | null
          id?: string
          organization_id?: string
          reason?: string
          requested_at?: string
          requested_by?: string | null
          resource_id?: string
          resource_type?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "deletion_requests_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deletion_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deletion_requests_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      form_templates: {
        Row: {
          client_id: string
          id: string
          schema: Json
          updated_at: string
        }
        Insert: {
          client_id: string
          id?: string
          schema?: Json
          updated_at?: string
        }
        Update: {
          client_id?: string
          id?: string
          schema?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "form_templates_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      google_sync_runs: {
        Row: {
          completed_at: string | null
          created_at: string
          cursor: string | null
          failed_count: number
          id: string
          last_error_code: string | null
          organization_id: string
          phase: string
          processed_count: number
          requested_by: string
          status: string
          succeeded_count: number
          updated_at: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          cursor?: string | null
          failed_count?: number
          id?: string
          last_error_code?: string | null
          organization_id: string
          phase?: string
          processed_count?: number
          requested_by: string
          status?: string
          succeeded_count?: number
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          cursor?: string | null
          failed_count?: number
          id?: string
          last_error_code?: string | null
          organization_id?: string
          phase?: string
          processed_count?: number
          requested_by?: string
          status?: string
          succeeded_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_sync_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      internal_work_mutation_keys: {
        Row: {
          actor_id: string
          created_at: string
          idempotency_key: string
          organization_id: string
          record_id: string
          request_hash: string
        }
        Insert: {
          actor_id: string
          created_at?: string
          idempotency_key: string
          organization_id: string
          record_id: string
          request_hash: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          idempotency_key?: string
          organization_id?: string
          record_id?: string
          request_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "internal_work_mutation_keys_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "internal_work_mutation_keys_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "internal_work_records"
            referencedColumns: ["id"]
          },
        ]
      }
      internal_work_records: {
        Row: {
          created_at: string
          deleted_at: string | null
          end_at: string
          id: string
          note: string | null
          organization_id: string
          recorded_by: string
          staff_id: string
          start_at: string
          status: string
          title: string
          updated_at: string
          work_hours: number
          work_type: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          end_at: string
          id?: string
          note?: string | null
          organization_id: string
          recorded_by: string
          staff_id: string
          start_at: string
          status?: string
          title: string
          updated_at?: string
          work_hours: number
          work_type?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          end_at?: string
          id?: string
          note?: string | null
          organization_id?: string
          recorded_by?: string
          staff_id?: string
          start_at?: string
          status?: string
          title?: string
          updated_at?: string
          work_hours?: number
          work_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "internal_work_records_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "internal_work_records_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "internal_work_records_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          email: string | null
          expires_at: string | null
          id: string
          is_used: boolean | null
          organization_id: string
          role: string | null
          role_ids: string[]
          staff_id: string | null
          target_client_ids: string[] | null
          target_name: string | null
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          expires_at?: string | null
          id?: string
          is_used?: boolean | null
          organization_id: string
          role?: string | null
          role_ids?: string[]
          staff_id?: string | null
          target_client_ids?: string[] | null
          target_name?: string | null
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          expires_at?: string | null
          id?: string
          is_used?: boolean | null
          organization_id?: string
          role?: string | null
          role_ids?: string[]
          staff_id?: string | null
          target_client_ids?: string[] | null
          target_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invitations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
        ]
      }
      labor_premium_types: {
        Row: {
          builtin_type: string | null
          calc_method: string
          created_at: string
          display_order: number
          id: string
          is_enabled: boolean
          name: string
          night_end_hour: number | null
          night_start_hour: number | null
          organization_id: string
          overtime_daily_threshold_hours: number | null
          overtime_weekly_threshold_hours: number | null
          rate: number
          updated_at: string
          variable_overtime_period: string | null
          variable_overtime_threshold_hours: number | null
          variable_working_hours_enabled: boolean
        }
        Insert: {
          builtin_type?: string | null
          calc_method: string
          created_at?: string
          display_order?: number
          id?: string
          is_enabled?: boolean
          name: string
          night_end_hour?: number | null
          night_start_hour?: number | null
          organization_id: string
          overtime_daily_threshold_hours?: number | null
          overtime_weekly_threshold_hours?: number | null
          rate: number
          updated_at?: string
          variable_overtime_period?: string | null
          variable_overtime_threshold_hours?: number | null
          variable_working_hours_enabled?: boolean
        }
        Update: {
          builtin_type?: string | null
          calc_method?: string
          created_at?: string
          display_order?: number
          id?: string
          is_enabled?: boolean
          name?: string
          night_end_hour?: number | null
          night_start_hour?: number | null
          organization_id?: string
          overtime_daily_threshold_hours?: number | null
          overtime_weekly_threshold_hours?: number | null
          rate?: number
          updated_at?: string
          variable_overtime_period?: string | null
          variable_overtime_threshold_hours?: number | null
          variable_working_hours_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "labor_premium_types_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      login_attempts: {
        Row: {
          created_at: string
          email_hash: string | null
          id: string
          ip_hash: string | null
          outcome: string
          user_agent: string | null
        }
        Insert: {
          created_at?: string
          email_hash?: string | null
          id?: string
          ip_hash?: string | null
          outcome?: string
          user_agent?: string | null
        }
        Update: {
          created_at?: string
          email_hash?: string | null
          id?: string
          ip_hash?: string | null
          outcome?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      maintenance_run_items: {
        Row: {
          action: string
          after_hash: string | null
          before_state: Json
          created_at: string
          id: string
          resource_id: string
          resource_type: string
          result: string
          run_id: string
        }
        Insert: {
          action: string
          after_hash?: string | null
          before_state?: Json
          created_at?: string
          id?: string
          resource_id: string
          resource_type: string
          result?: string
          run_id: string
        }
        Update: {
          action?: string
          after_hash?: string | null
          before_state?: Json
          created_at?: string
          id?: string
          resource_id?: string
          resource_type?: string
          result?: string
          run_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_run_items_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "maintenance_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      maintenance_runs: {
        Row: {
          applied_at: string | null
          created_at: string
          id: string
          kind: string
          organization_id: string
          requested_by: string | null
          status: string
          summary: Json
          target_month: string | null
        }
        Insert: {
          applied_at?: string | null
          created_at?: string
          id?: string
          kind: string
          organization_id: string
          requested_by?: string | null
          status: string
          summary?: Json
          target_month?: string | null
        }
        Update: {
          applied_at?: string | null
          created_at?: string
          id?: string
          kind?: string
          organization_id?: string
          requested_by?: string | null
          status?: string
          summary?: Json
          target_month?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "maintenance_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          actor_id: string | null
          category: string | null
          content: string
          created_at: string | null
          dedupe_key: string | null
          event_type: string | null
          id: string
          is_read: boolean | null
          link_url: string | null
          organization_id: string | null
          priority: string | null
          read_at: string | null
          resource_id: string | null
          resource_type: string | null
          title: string | null
          type: string
          user_id: string | null
        }
        Insert: {
          actor_id?: string | null
          category?: string | null
          content: string
          created_at?: string | null
          dedupe_key?: string | null
          event_type?: string | null
          id?: string
          is_read?: boolean | null
          link_url?: string | null
          organization_id?: string | null
          priority?: string | null
          read_at?: string | null
          resource_id?: string | null
          resource_type?: string | null
          title?: string | null
          type: string
          user_id?: string | null
        }
        Update: {
          actor_id?: string | null
          category?: string | null
          content?: string
          created_at?: string | null
          dedupe_key?: string | null
          event_type?: string | null
          id?: string
          is_read?: boolean | null
          link_url?: string | null
          organization_id?: string | null
          priority?: string | null
          read_at?: string | null
          resource_id?: string | null
          resource_type?: string | null
          title?: string | null
          type?: string
          user_id?: string | null
        }
        Relationships: []
      }
      oauth_nonces: {
        Row: {
          consumed_at: string | null
          created_at: string
          expires_at: string
          mode: string
          nonce_hash: string
          organization_id: string | null
          provider: string
          requires_google_identity_match: boolean
          user_id: string
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          mode?: string
          nonce_hash: string
          organization_id?: string | null
          provider: string
          requires_google_identity_match?: boolean
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          mode?: string
          nonce_hash?: string
          organization_id?: string | null
          provider?: string
          requires_google_identity_match?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_nonces_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_member_roles: {
        Row: {
          organization_id: string
          role_id: string
          user_id: string
        }
        Insert: {
          organization_id: string
          role_id: string
          user_id: string
        }
        Update: {
          organization_id?: string
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fk_member"
            columns: ["organization_id", "user_id"]
            isOneToOne: false
            referencedRelation: "organization_members"
            referencedColumns: ["organization_id", "user_id"]
          },
          {
            foreignKeyName: "organization_member_roles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "organization_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          id: string
          organization_id: string | null
          role: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          organization_id?: string | null
          role: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string | null
          role?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_roles: {
        Row: {
          color: string | null
          created_at: string
          id: string
          is_preset: boolean
          name: string
          organization_id: string
          permissions: Json
        }
        Insert: {
          color?: string | null
          created_at?: string
          id?: string
          is_preset?: boolean
          name: string
          organization_id: string
          permissions?: Json
        }
        Update: {
          color?: string | null
          created_at?: string
          id?: string
          is_preset?: boolean
          name?: string
          organization_id?: string
          permissions?: Json
        }
        Relationships: [
          {
            foreignKeyName: "organization_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          google_calendar_id: string | null
          google_connection_checked_at: string | null
          google_connection_error_code: string | null
          google_connection_status: string
          google_folder_id: string | null
          google_refresh_token: string | null
          id: string
          name: string
          retention_until: string | null
          retention_years: number
          travel_cost_rate_yen_per_km: number
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          google_calendar_id?: string | null
          google_connection_checked_at?: string | null
          google_connection_error_code?: string | null
          google_connection_status?: string
          google_folder_id?: string | null
          google_refresh_token?: string | null
          id?: string
          name: string
          retention_until?: string | null
          retention_years?: number
          travel_cost_rate_yen_per_km?: number
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          google_calendar_id?: string | null
          google_connection_checked_at?: string | null
          google_connection_error_code?: string | null
          google_connection_status?: string
          google_folder_id?: string | null
          google_refresh_token?: string | null
          id?: string
          name?: string
          retention_until?: string | null
          retention_years?: number
          travel_cost_rate_yen_per_km?: number
        }
        Relationships: [
          {
            foreignKeyName: "organizations_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      password_reset_requests: {
        Row: {
          created_at: string
          email_hash: string
          id: number
          ip_hash: string | null
        }
        Insert: {
          created_at?: string
          email_hash: string
          id?: never
          ip_hash?: string | null
        }
        Update: {
          created_at?: string
          email_hash?: string
          id?: never
          ip_hash?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          agreed_at: string | null
          avatar_url: string | null
          created_at: string
          deleted_at: string | null
          deletion_reason: string | null
          id: string
          is_agreed: boolean | null
          last_organization_id: string | null
          name: string
          role: string | null
        }
        Insert: {
          agreed_at?: string | null
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          deletion_reason?: string | null
          id: string
          is_agreed?: boolean | null
          last_organization_id?: string | null
          name: string
          role?: string | null
        }
        Update: {
          agreed_at?: string | null
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          deletion_reason?: string | null
          id?: string
          is_agreed?: boolean | null
          last_organization_id?: string | null
          name?: string
          role?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_last_organization_id_fkey"
            columns: ["last_organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      reauth_grants: {
        Row: {
          attendance_v2_decision_id: string | null
          attendance_v2_mode_version: number | null
          attendance_v2_organization_id: string | null
          attendance_v2_review_id: string | null
          auth_session_id: string
          created_at: string
          expires_at: string
          purpose: string
          token_hash: string
          used_at: string | null
          user_id: string
        }
        Insert: {
          attendance_v2_decision_id?: string | null
          attendance_v2_mode_version?: number | null
          attendance_v2_organization_id?: string | null
          attendance_v2_review_id?: string | null
          auth_session_id: string
          created_at?: string
          expires_at: string
          purpose: string
          token_hash: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          attendance_v2_decision_id?: string | null
          attendance_v2_mode_version?: number | null
          attendance_v2_organization_id?: string | null
          attendance_v2_review_id?: string | null
          auth_session_id?: string
          created_at?: string
          expires_at?: string
          purpose?: string
          token_hash?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      record_versions: {
        Row: {
          actor_id: string | null
          change_reason: string | null
          confirmed_by: string | null
          created_at: string
          id: string
          organization_id: string
          previous_hash: string | null
          resource_id: string
          resource_type: string
          session_id: string | null
          snapshot: Json
          snapshot_hash: string | null
          version_number: number
        }
        Insert: {
          actor_id?: string | null
          change_reason?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          organization_id: string
          previous_hash?: string | null
          resource_id: string
          resource_type: string
          session_id?: string | null
          snapshot: Json
          snapshot_hash?: string | null
          version_number: number
        }
        Update: {
          actor_id?: string | null
          change_reason?: string | null
          confirmed_by?: string | null
          created_at?: string
          id?: string
          organization_id?: string
          previous_hash?: string | null
          resource_id?: string
          resource_type?: string
          session_id?: string | null
          snapshot?: Json
          snapshot_hash?: string | null
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "record_versions_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_versions_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_versions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      report_actual_staffs: {
        Row: {
          created_at: string
          id: string
          report_id: string
          sort_order: number
          staff_id: string
          staff_role_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          report_id: string
          sort_order?: number
          staff_id: string
          staff_role_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          report_id?: string
          sort_order?: number
          staff_id?: string
          staff_role_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_actual_staffs_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_actual_staffs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_actual_staffs_staff_role_id_fkey"
            columns: ["staff_role_id"]
            isOneToOne: false
            referencedRelation: "staff_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      report_autosaves: {
        Row: {
          autosave_revision: number
          base_content_revision: number | null
          client_id: string
          created_at: string
          draft_key: string
          editor_user_id: string
          expires_at: string
          id: string
          organization_id: string
          payload: Json
          report_id: string | null
          updated_at: string
        }
        Insert: {
          autosave_revision?: number
          base_content_revision?: number | null
          client_id: string
          created_at?: string
          draft_key: string
          editor_user_id: string
          expires_at?: string
          id?: string
          organization_id: string
          payload?: Json
          report_id?: string | null
          updated_at?: string
        }
        Update: {
          autosave_revision?: number
          base_content_revision?: number | null
          client_id?: string
          created_at?: string
          draft_key?: string
          editor_user_id?: string
          expires_at?: string
          id?: string
          organization_id?: string
          payload?: Json
          report_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_autosaves_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_autosaves_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_autosaves_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      report_corrections: {
        Row: {
          corrected_by: string
          corrected_revision_id: string
          created_at: string
          prior_revision_id: string
          reason: string
          report_id: string
        }
        Insert: {
          corrected_by: string
          corrected_revision_id: string
          created_at?: string
          prior_revision_id: string
          reason: string
          report_id: string
        }
        Update: {
          corrected_by?: string
          corrected_revision_id?: string
          created_at?: string
          prior_revision_id?: string
          reason?: string
          report_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_corrections_corrected_revision_id_fkey"
            columns: ["corrected_revision_id"]
            isOneToOne: false
            referencedRelation: "record_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_corrections_prior_revision_id_fkey"
            columns: ["prior_revision_id"]
            isOneToOne: false
            referencedRelation: "record_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_corrections_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      report_image_upload_events: {
        Row: {
          canceled_at: string | null
          completed_at: string | null
          created_at: string
          id: number
          machine_actor_session: string | null
          machine_attempt_id: string | null
          report_id: string
          reservation_id: string
          user_id: string
        }
        Insert: {
          canceled_at?: string | null
          completed_at?: string | null
          created_at?: string
          id?: never
          machine_actor_session?: string | null
          machine_attempt_id?: string | null
          report_id: string
          reservation_id?: string
          user_id: string
        }
        Update: {
          canceled_at?: string | null
          completed_at?: string | null
          created_at?: string
          id?: never
          machine_actor_session?: string | null
          machine_attempt_id?: string | null
          report_id?: string
          reservation_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_image_upload_events_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      report_images: {
        Row: {
          created_at: string | null
          id: string
          report_id: string | null
          storage_path: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          report_id?: string | null
          storage_path: string
        }
        Update: {
          created_at?: string | null
          id?: string
          report_id?: string | null
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_images_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      report_mutation_keys: {
        Row: {
          actor_id: string
          created_at: string
          idempotency_key: string
          operation: string
          organization_id: string
          request_hash: string
          result: Json
        }
        Insert: {
          actor_id: string
          created_at?: string
          idempotency_key: string
          operation: string
          organization_id: string
          request_hash: string
          result: Json
        }
        Update: {
          actor_id?: string
          created_at?: string
          idempotency_key?: string
          operation?: string
          organization_id?: string
          request_hash?: string
          result?: Json
        }
        Relationships: [
          {
            foreignKeyName: "report_mutation_keys_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      report_shifts: {
        Row: {
          created_at: string
          id: string
          is_primary: boolean
          report_id: string
          shift_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_primary?: boolean
          report_id: string
          shift_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_primary?: boolean
          report_id?: string
          shift_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_shifts_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_shifts_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      report_values: {
        Row: {
          data: Json
          report_id: string
        }
        Insert: {
          data?: Json
          report_id: string
        }
        Update: {
          data?: Json
          report_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_values_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: true
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          actual_service_type_id: string | null
          approved_at: string | null
          approved_by: string | null
          client_id: string
          content_revision: number
          created_at: string
          current_revision_id: string | null
          current_version: number
          deleted_at: string | null
          deleted_by: string | null
          deletion_reason: string | null
          end_at: string | null
          end_time: string | null
          helper_id: string
          id: string
          legal_hold_at: string | null
          legal_hold_reason: string | null
          retention_until: string | null
          segment_id: string | null
          service_date: string | null
          shift_id: string | null
          start_at: string | null
          start_time: string | null
          status: string | null
          updated_at: string | null
        }
        Insert: {
          actual_service_type_id?: string | null
          approved_at?: string | null
          approved_by?: string | null
          client_id: string
          content_revision?: number
          created_at?: string
          current_revision_id?: string | null
          current_version?: number
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          end_at?: string | null
          end_time?: string | null
          helper_id: string
          id?: string
          legal_hold_at?: string | null
          legal_hold_reason?: string | null
          retention_until?: string | null
          segment_id?: string | null
          service_date?: string | null
          shift_id?: string | null
          start_at?: string | null
          start_time?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Update: {
          actual_service_type_id?: string | null
          approved_at?: string | null
          approved_by?: string | null
          client_id?: string
          content_revision?: number
          created_at?: string
          current_revision_id?: string | null
          current_version?: number
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          end_at?: string | null
          end_time?: string | null
          helper_id?: string
          id?: string
          legal_hold_at?: string | null
          legal_hold_reason?: string | null
          retention_until?: string | null
          segment_id?: string | null
          service_date?: string | null
          shift_id?: string | null
          start_at?: string | null
          start_time?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_actual_service_type_id_fkey"
            columns: ["actual_service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_current_revision_id_fkey"
            columns: ["current_revision_id"]
            isOneToOne: false
            referencedRelation: "record_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_helper_id_fkey"
            columns: ["helper_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "shift_segments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      retention_policies: {
        Row: {
          legal_basis: string
          organization_id: string
          resource_type: string
          retention_years: number
          reviewed_at: string
          reviewed_by: string | null
        }
        Insert: {
          legal_basis: string
          organization_id: string
          resource_type: string
          retention_years: number
          reviewed_at?: string
          reviewed_by?: string | null
        }
        Update: {
          legal_basis?: string
          organization_id?: string
          resource_type?: string
          retention_years?: number
          reviewed_at?: string
          reviewed_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "retention_policies_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "retention_policies_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      security_incidents: {
        Row: {
          closed_at: string | null
          contained_at: string | null
          created_at: string
          detected_at: string
          id: string
          owner_id: string | null
          personal_data_impact: string | null
          regulator_reference: string | null
          severity: string
          status: string
          summary: string
        }
        Insert: {
          closed_at?: string | null
          contained_at?: string | null
          created_at?: string
          detected_at: string
          id?: string
          owner_id?: string | null
          personal_data_impact?: string | null
          regulator_reference?: string | null
          severity: string
          status: string
          summary: string
        }
        Update: {
          closed_at?: string | null
          contained_at?: string | null
          created_at?: string
          detected_at?: string
          id?: string
          owner_id?: string | null
          personal_data_impact?: string | null
          regulator_reference?: string | null
          severity?: string
          status?: string
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "security_incidents_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      service_types: {
        Row: {
          created_at: string
          deleted_at: string | null
          id: string
          is_active: boolean
          name: string
          organization_id: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          name: string
          organization_id: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          name?: string
          organization_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "service_types_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_pattern_segment_staffs: {
        Row: {
          created_at: string
          id: string
          segment_id: string
          staff_id: string
          staff_role_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          segment_id: string
          staff_id: string
          staff_role_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          segment_id?: string
          staff_id?: string
          staff_role_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shift_pattern_segment_staffs_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "shift_pattern_segments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_pattern_segment_staffs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_pattern_segment_staffs_staff_role_id_fkey"
            columns: ["staff_role_id"]
            isOneToOne: false
            referencedRelation: "staff_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_pattern_segments: {
        Row: {
          created_at: string
          end_time: string
          id: string
          pattern_id: string
          service_type_id: string | null
          sort_order: number
          start_time: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          end_time: string
          id?: string
          pattern_id: string
          service_type_id?: string | null
          sort_order?: number
          start_time: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          end_time?: string
          id?: string
          pattern_id?: string
          service_type_id?: string | null
          sort_order?: number
          start_time?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_pattern_segments_pattern_id_fkey"
            columns: ["pattern_id"]
            isOneToOne: false
            referencedRelation: "shift_patterns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_pattern_segments_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_pattern_staffs: {
        Row: {
          pattern_id: string
          staff_id: string
        }
        Insert: {
          pattern_id: string
          staff_id: string
        }
        Update: {
          pattern_id?: string
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_pattern_staffs_pattern_id_fkey"
            columns: ["pattern_id"]
            isOneToOne: false
            referencedRelation: "shift_patterns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_pattern_staffs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_patterns: {
        Row: {
          client_id: string
          created_at: string | null
          deleted_at: string | null
          deleted_by: string | null
          effective_from: string | null
          effective_until: string | null
          end_time: string
          id: string
          organization_id: string
          retention_until: string | null
          rrule: string
          start_time: string
          supersedes_pattern_id: string | null
          title: string | null
          updated_at: string | null
        }
        Insert: {
          client_id: string
          created_at?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          effective_from?: string | null
          effective_until?: string | null
          end_time: string
          id?: string
          organization_id: string
          retention_until?: string | null
          rrule: string
          start_time: string
          supersedes_pattern_id?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          effective_from?: string | null
          effective_until?: string | null
          end_time?: string
          id?: string
          organization_id?: string
          retention_until?: string | null
          rrule?: string
          start_time?: string
          supersedes_pattern_id?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shift_patterns_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_patterns_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_patterns_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_patterns_supersedes_pattern_id_fkey"
            columns: ["supersedes_pattern_id"]
            isOneToOne: false
            referencedRelation: "shift_patterns"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_segment_staffs: {
        Row: {
          created_at: string
          id: string
          segment_id: string
          staff_id: string
          staff_role_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          segment_id: string
          staff_id: string
          staff_role_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          segment_id?: string
          staff_id?: string
          staff_role_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shift_segment_staffs_segment_id_fkey"
            columns: ["segment_id"]
            isOneToOne: false
            referencedRelation: "shift_segments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_segment_staffs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_segment_staffs_staff_role_id_fkey"
            columns: ["staff_role_id"]
            isOneToOne: false
            referencedRelation: "staff_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_segments: {
        Row: {
          created_at: string
          end_at: string
          id: string
          service_type_id: string | null
          shift_id: string
          sort_order: number
          source_pattern_segment_id: string | null
          start_at: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          end_at: string
          id?: string
          service_type_id?: string | null
          shift_id: string
          sort_order?: number
          source_pattern_segment_id?: string | null
          start_at: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          end_at?: string
          id?: string
          service_type_id?: string | null
          shift_id?: string
          sort_order?: number
          source_pattern_segment_id?: string | null
          start_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_segments_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_segments_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_segments_source_pattern_segment_id_fkey"
            columns: ["source_pattern_segment_id"]
            isOneToOne: false
            referencedRelation: "shift_pattern_segments"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_staffs: {
        Row: {
          created_at: string | null
          shift_id: string
          staff_id: string
        }
        Insert: {
          created_at?: string | null
          shift_id: string
          staff_id: string
        }
        Update: {
          created_at?: string | null
          shift_id?: string
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_staffs_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_staffs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staffs"
            referencedColumns: ["id"]
          },
        ]
      }
      shifts: {
        Row: {
          base_shift_id: string | null
          cancel_reason: string | null
          client_id: string
          created_at: string | null
          deleted_at: string | null
          deleted_by: string | null
          deletion_reason: string | null
          end_at: string
          google_event_id: string | null
          google_sync_error: string | null
          google_sync_status: string | null
          google_synced_at: string | null
          id: string
          is_modified: boolean | null
          is_recurring: boolean | null
          legal_hold_at: string | null
          organization_id: string
          pattern_id: string | null
          retention_until: string | null
          rrule: string | null
          start_at: string
          status: string | null
          title: string | null
          updated_at: string | null
        }
        Insert: {
          base_shift_id?: string | null
          cancel_reason?: string | null
          client_id: string
          created_at?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          end_at: string
          google_event_id?: string | null
          google_sync_error?: string | null
          google_sync_status?: string | null
          google_synced_at?: string | null
          id?: string
          is_modified?: boolean | null
          is_recurring?: boolean | null
          legal_hold_at?: string | null
          organization_id: string
          pattern_id?: string | null
          retention_until?: string | null
          rrule?: string | null
          start_at: string
          status?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          base_shift_id?: string | null
          cancel_reason?: string | null
          client_id?: string
          created_at?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          end_at?: string
          google_event_id?: string | null
          google_sync_error?: string | null
          google_sync_status?: string | null
          google_synced_at?: string | null
          id?: string
          is_modified?: boolean | null
          is_recurring?: boolean | null
          legal_hold_at?: string | null
          organization_id?: string
          pattern_id?: string | null
          retention_until?: string | null
          rrule?: string | null
          start_at?: string
          status?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shifts_base_shift_id_fkey"
            columns: ["base_shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_position_presets: {
        Row: {
          created_at: string
          id: string
          name: string
          organization_id: string
          sort_order: number | null
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          organization_id: string
          sort_order?: number | null
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_position_presets_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_roles: {
        Row: {
          created_at: string
          deleted_at: string | null
          id: string
          is_active: boolean
          is_unpaid: boolean
          name: string
          organization_id: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          is_unpaid?: boolean
          name: string
          organization_id: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          is_unpaid?: boolean
          name?: string
          organization_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "staff_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      staffs: {
        Row: {
          archived_at: string | null
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          deletion_reason: string | null
          employment_type: string | null
          id: string
          name: string
          organization_id: string
          positions: string[] | null
          retention_until: string | null
          sort_order: number | null
          updated_at: string | null
          user_id: string | null
          work_style: string | null
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          employment_type?: string | null
          id?: string
          name: string
          organization_id: string
          positions?: string[] | null
          retention_until?: string | null
          sort_order?: number | null
          updated_at?: string | null
          user_id?: string | null
          work_style?: string | null
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deletion_reason?: string | null
          employment_type?: string | null
          id?: string
          name?: string
          organization_id?: string
          positions?: string[] | null
          retention_until?: string | null
          sort_order?: number | null
          updated_at?: string | null
          user_id?: string | null
          work_style?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ghost_staffs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staffs_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staffs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stepup_reauth_challenges: {
        Row: {
          consumed_at: string | null
          created_at: string
          expires_at: string
          nonce_hash: string
          provider: string
          purpose: string
          user_id: string
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          nonce_hash: string
          provider: string
          purpose: string
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          nonce_hash?: string
          provider?: string
          purpose?: string
          user_id?: string
        }
        Relationships: []
      }
      user_deletion_requests: {
        Row: {
          approved_by: string | null
          completed_at: string | null
          decided_at: string | null
          id: string
          requested_at: string
          retention_basis: string
          status: string
          user_id: string
        }
        Insert: {
          approved_by?: string | null
          completed_at?: string | null
          decided_at?: string | null
          id?: string
          requested_at?: string
          retention_basis: string
          status?: string
          user_id: string
        }
        Update: {
          approved_by?: string | null
          completed_at?: string | null
          decided_at?: string | null
          id?: string
          requested_at?: string
          retention_basis?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_deletion_requests_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_session_activity: {
        Row: {
          absolute_expires_at: string
          auth_session_id: string
          created_at: string
          last_activity: string
          revoked_at: string | null
          session_hash: string
          user_id: string
        }
        Insert: {
          absolute_expires_at: string
          auth_session_id: string
          created_at?: string
          last_activity?: string
          revoked_at?: string | null
          session_hash: string
          user_id: string
        }
        Update: {
          absolute_expires_at?: string
          auth_session_id?: string
          created_at?: string
          last_activity?: string
          revoked_at?: string | null
          session_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      vendor_registry: {
        Row: {
          approved_by: string | null
          contract_reviewed_at: string | null
          data_categories: string[]
          exit_plan: string
          id: string
          next_review_at: string | null
          processing_countries: string[]
          security_assessment_uri: string | null
          service_name: string
          subprocessors_uri: string | null
          vendor_name: string
        }
        Insert: {
          approved_by?: string | null
          contract_reviewed_at?: string | null
          data_categories?: string[]
          exit_plan: string
          id?: string
          next_review_at?: string | null
          processing_countries?: string[]
          security_assessment_uri?: string | null
          service_name: string
          subprocessors_uri?: string | null
          vendor_name: string
        }
        Update: {
          approved_by?: string | null
          contract_reviewed_at?: string | null
          data_categories?: string[]
          exit_plan?: string
          id?: string
          next_review_at?: string | null
          processing_countries?: string[]
          security_assessment_uri?: string | null
          service_name?: string
          subprocessors_uri?: string | null
          vendor_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_registry_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitation_atomic: {
        Args: { p_code: string; p_session_id?: string }
        Returns: string
      }
      accept_invitation_atomic_email_checked_internal: {
        Args: { p_code: string; p_session_id?: string }
        Returns: string
      }
      account_remove: {
        Args: {
          p_organization_id: string
          p_status: string
          p_target_id: string
        }
        Returns: undefined
      }
      account_replace_member_roles: {
        Args: {
          p_organization_id: string
          p_role_ids: string[]
          p_target_user_id: string
        }
        Returns: undefined
      }
      account_update_role: {
        Args: {
          p_new_role: string
          p_organization_id: string
          p_status: string
          p_target_id: string
        }
        Returns: undefined
      }
      act_attendance_v2_allocation_claim: {
        Args: {
          p_action_id: string
          p_case_id: string
          p_decision: string
          p_operand: string
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: Json
      }
      add_organization_owner_atomic: {
        Args: {
          p_org_id: string
          p_reauth_token: string
          p_target_user_id: string
        }
        Returns: undefined
      }
      add_report_shift_link: {
        Args: { p_org_id: string; p_report_id: string; p_shift_id: string }
        Returns: undefined
      }
      apply_attendance_v2_authority_review: {
        Args: {
          p_decision: string
          p_org: string
          p_proof: string
          p_review: string
        }
        Returns: string
      }
      apply_attendance_v2_external_payroll_result: {
        Args: {
          p_expected_pin: string
          p_organization_id: string
          p_reauth_token: string
          p_request_id: string
          p_result_id: string
          p_stage: string
        }
        Returns: Json
      }
      apply_attendance_v2_formal_mode_decision: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_identity_setup_decision: {
        Args: {
          p_decision_id: string
          p_expected_mode_version: number
          p_organization_id: string
          p_reauth_token: string
        }
        Returns: boolean
      }
      apply_attendance_v2_manual_grant_decision: {
        Args: {
          p_decision_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_office_settings_grant: {
        Args: {
          p_case_id: string
          p_org_id: string
          p_review_id: string
          p_token: string
        }
        Returns: Json
      }
      apply_attendance_v2_office_source_selection: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_ordinary_approval_case: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_payroll_verification: {
        Args: {
          p_case_id: string
          p_expected_pin: string
          p_organization_id: string
          p_reauth_token: string
          p_request_id: string
          p_stage: string
        }
        Returns: Json
      }
      apply_attendance_v2_privilege_office_decision: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_setup_initial_responsible: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_setup_mode_decision: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_attendance_v2_statement: {
        Args: {
          p_case: string
          p_org: string
          p_pin: string
          p_request: string
          p_stage: string
          p_token: string
        }
        Returns: Json
      }
      apply_attendance_v2_statement_offer: {
        Args: { p_id: string; p_org: string; p_pin: string; p_token: string }
        Returns: boolean
      }
      apply_attendance_v2_worker_binding_case: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      apply_payroll_operation: {
        Args: {
          p_contract: string
          p_end: string
          p_org: string
          p_pin: string
          p_request: string
          p_staff: string
          p_stage: string
          p_start: string
          p_statement: string
        }
        Returns: Json
      }
      approve_ai_import_candidate: {
        Args: {
          p_candidate_id: string
          p_client_id: string
          p_end_at: string
          p_organization_id: string
          p_session_id: string
          p_staff_id: string
          p_start_at: string
          p_travel_cost_yen: number
          p_travel_method: string
          p_values: Json
        }
        Returns: string
      }
      approve_attendance_v2_office_source_selection: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      approve_attendance_v2_ordinary_adjustment: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      attendance_connector_choices: {
        Args: { p_choice: string; p_org: string; p_permit: string }
        Returns: Json
      }
      attendance_v2_connector_choices: {
        Args: { p_choice: string; p_org: string; p_permit: string }
        Returns: Json
      }
      attendance_v2_former_desk: {
        Args: { p_action?: string; p_day?: string; p_desk?: string }
        Returns: Json
      }
      attendance_v2_leave_terms: {
        Args: {
          p_action: string
          p_label: string
          p_org: string
          p_ticket: string
        }
        Returns: Json
      }
      attendance_v2_own_extension_proposal: {
        Args: {
          p_decision: string
          p_grant: number
          p_mode: number
          p_org: string
          p_reason?: string
        }
        Returns: Json
      }
      attendance_v2_own_leave: {
        Args: {
          p_day: string
          p_from?: number
          p_grant: number
          p_lot?: string
          p_mode: number
          p_org: string
          p_request?: string
          p_unit?: string
          p_until?: number
        }
        Returns: Json
      }
      attendance_v2_privilege_bootstrap_inbox: {
        Args: { p_org_id: string }
        Returns: Json
      }
      attendance_v2_privilege_bootstrap_inbox_setup: {
        Args: { p_org_id: string }
        Returns: Json
      }
      attendance_v2_privilege_bootstrap_prepare_from_intake: {
        Args: { p_intake_id: string; p_org_id: string }
        Returns: Json
      }
      attendance_v2_privilege_bootstrap_prepare_from_intake_setup: {
        Args: { p_intake_id: string; p_org_id: string }
        Returns: Json
      }
      attendance_v2_privilege_bootstrap_review_from_intake: {
        Args: {
          p_intake_id: string
          p_org_id: string
          p_review_id: string
          p_token: string
        }
        Returns: Json
      }
      attendance_v2_privilege_bootstrap_review_from_intake_setup: {
        Args: {
          p_intake_id: string
          p_org_id: string
          p_review_id: string
          p_token: string
        }
        Returns: Json
      }
      attendance_v2_punch_recovery: {
        Args: {
          p_decision: string
          p_grant: number
          p_kind: string
          p_mode: number
          p_org: string
          p_reason: string
          p_time: number
        }
        Returns: Json
      }
      attendance_v2_visit_correction: {
        Args: { p_action: string; p_day: string; p_input: Json; p_org: string }
        Returns: Json
      }
      attendance_v2_visit_exception: {
        Args: { p_action: string; p_day: string; p_input: Json; p_org: string }
        Returns: Json
      }
      attendance_v2_visit_reconciliation: {
        Args: { p_action: string; p_day: string; p_input: Json; p_org: string }
        Returns: Json
      }
      attendance_v2_workflow: {
        Args: { p_action: string; p_org: string; p_ticket: string }
        Returns: Json
      }
      attest_report_image_machine: {
        Args: { p_reservation: string; p_sha: string; p_size: number }
        Returns: boolean
      }
      attest_report_image_machine_recovery: {
        Args: { p_reservation: string; p_sha: string; p_size: number }
        Returns: boolean
      }
      begin_audit_archive: {
        Args: { p_include_v1?: boolean; p_positions?: Json }
        Returns: string
      }
      begin_audit_verification_request: {
        Args: { p_context_digest: string; p_request_id: string }
        Returns: string
      }
      begin_audit_verification_snapshot: { Args: never; Returns: string }
      begin_report_image_machine_recovery: {
        Args: {
          p_attempt: string
          p_organization: string
          p_report: string
          p_verifier_session: string
        }
        Returns: boolean
      }
      cache_audit_archive: {
        Args: { p_destination: string; p_digest: string; p_ordinal: string }
        Returns: undefined
      }
      can_attendance_v2_payroll_trial: {
        Args: { p_organization_id: string; p_staff_id: string }
        Returns: boolean
      }
      check_attendance_v2_office_settings_authority: {
        Args: { p_office_id: string; p_org_id: string; p_permission: string }
        Returns: boolean
      }
      check_attendance_v2_office_settings_privilege: {
        Args: { p_org_id: string }
        Returns: boolean
      }
      check_mcp_shift_read: {
        Args: { p_organization_id: string }
        Returns: boolean
      }
      claim_report_image_machine: {
        Args: {
          p_organization: string
          p_report: string
          p_reservation: string
          p_sha: string
          p_size: number
          p_verifier_session: string
          p_writer_session: string
        }
        Returns: boolean
      }
      close_attendance_period: {
        Args: {
          p_end: string
          p_org: string
          p_pin: string
          p_prior?: string
          p_reason?: string
          p_request: string
          p_staff: string
          p_start: string
        }
        Returns: Json
      }
      complete_google_oauth_connection: {
        Args: {
          p_calendar_id: string
          p_encrypted_refresh_token: string
          p_org_id: string
          p_status: string
        }
        Returns: undefined
      }
      confirm_attendance_v2_additional_identity_case: {
        Args: {
          p_case_id: string
          p_expected_mode_version: number
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: boolean
      }
      confirm_attendance_v2_allocation_value_policy_stage: {
        Args: {
          p_action_id: string
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: Json
      }
      confirm_attendance_v2_formal_mode_decision: {
        Args: {
          p_decision_id: string
          p_org_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      confirm_attendance_v2_holiday_calendar: {
        Args: {
          p_grant_version: number
          p_organization_id: string
          p_proof: string
          p_proposal_id: string
          p_review_id: string
        }
        Returns: string
      }
      confirm_attendance_v2_identity_impact: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_pin: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: string
      }
      confirm_attendance_v2_manual_grant_review: {
        Args: {
          p_decision_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      confirm_attendance_v2_month_close_case: {
        Args: {
          p_candidate_revision: string
          p_case_id: string
          p_organization_id: string
          p_proof: string
          p_review_id: string
        }
        Returns: boolean
      }
      confirm_attendance_v2_month_reopen: {
        Args: {
          p_case_id: string
          p_decision_id: string
          p_expected_pin: string
          p_organization_id: string
          p_proof: string
          p_reason: string
        }
        Returns: Json
      }
      confirm_attendance_v2_multirate_stage: {
        Args: {
          p_action_id: string
          p_offer_id: string
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: Json
      }
      confirm_attendance_v2_nonwork_case: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_proof: string
          p_review_id: string
        }
        Returns: boolean
      }
      confirm_attendance_v2_office_settings_grant_review: {
        Args: {
          p_case_id: string
          p_org_id: string
          p_review_id: string
          p_token: string
        }
        Returns: Json
      }
      confirm_attendance_v2_ordinary_approval_case: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      confirm_attendance_v2_ordinary_payroll: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
          p_stage: string
        }
        Returns: Json
      }
      confirm_attendance_v2_ordinary_payroll_setup: {
        Args: {
          p_decision_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      confirm_attendance_v2_ordinary_rule: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      confirm_attendance_v2_payroll_item_master_stage: {
        Args: {
          p_action_id: string
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: Json
      }
      confirm_attendance_v2_payroll_ordinary_value_stage: {
        Args: {
          p_action_id: string
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: Json
      }
      confirm_attendance_v2_payroll_source_stage: {
        Args: {
          p_action_id: string
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_stage: string
        }
        Returns: Json
      }
      confirm_attendance_v2_schedule: {
        Args: {
          p_grant_version: number
          p_organization_id: string
          p_proof: string
          p_proposal_id: string
          p_review_id: string
        }
        Returns: string
      }
      confirm_attendance_v2_schedule_no_assignment: {
        Args: {
          p_grant_version: number
          p_organization_id: string
          p_proof: string
          p_proposal_id: string
          p_review_id: string
        }
        Returns: string
      }
      confirm_attendance_v2_worker_binding_case: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      confirm_mcp_master_edit: { Args: { p_proposal: string }; Returns: Json }
      confirm_mcp_record_edit: { Args: { p_proposal: string }; Returns: Json }
      confirm_mcp_report_transition: {
        Args: { p_proposal: string }
        Returns: Json
      }
      confirm_mcp_report_transition_batch: {
        Args: { p_batch: string }
        Returns: Json
      }
      confirm_mcp_shift_cancel: {
        Args: { p_proposal_id: string }
        Returns: Json
      }
      confirm_mcp_shift_create: {
        Args: { p_proposal_id: string }
        Returns: Json
      }
      confirm_mcp_shift_update: {
        Args: { p_proposal_id: string }
        Returns: Json
      }
      confirm_mcp_shift_update_batch: {
        Args: { p_batch_id: string; p_proposal_ids: string[] }
        Returns: Json
      }
      create_attendance_group: {
        Args: { p_name: string; p_org: string }
        Returns: string
      }
      create_invitation_authorized: {
        Args: {
          p_code: string
          p_email: string
          p_organization_id: string
          p_role_ids?: string[]
          p_staff_id?: string
          p_target_name: string
        }
        Returns: undefined
      }
      create_labor_premium_type_atomic: {
        Args: {
          p_calc_method: string
          p_name: string
          p_night_end_hour: number
          p_night_start_hour: number
          p_organization_id: string
          p_rate: number
          p_variable_overtime_period?: string
          p_variable_overtime_threshold_hours?: number
          p_variable_working_hours_enabled?: boolean
        }
        Returns: string
      }
      create_notification: {
        Args: {
          p_actor_id?: string
          p_dedupe_key?: string
          p_event_type: string
          p_organization_id?: string
          p_resource_id?: string
          p_user_id: string
        }
        Returns: string
      }
      create_organization: { Args: { org_name: string }; Returns: string }
      create_service_type_atomic: {
        Args: { p_name: string; p_organization_id: string }
        Returns: string
      }
      create_shift_with_segments_atomic: {
        Args: { p_org_id: string; p_payload: Json }
        Returns: string
      }
      create_staff_role_atomic: {
        Args: {
          p_is_unpaid?: boolean
          p_name: string
          p_organization_id: string
        }
        Returns: string
      }
      current_user_has_password: { Args: never; Returns: boolean }
      decide_report_deletion: {
        Args: { p_decision: string; p_org_id: string; p_request_id: string }
        Returns: Json
      }
      delete_shift_segment_atomic: {
        Args: { p_org_id: string; p_segment_id: string }
        Returns: undefined
      }
      disable_mcp_import: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_kpi: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_master_edit: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_person_search: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_record_edit: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_record_read: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_report_transition: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_shift_cancel: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_shift_read: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      disable_mcp_shift_update: {
        Args: { p_organization_id: string }
        Returns: undefined
      }
      discard_ai_import_candidate: {
        Args: { p_candidate_id: string; p_organization_id: string }
        Returns: undefined
      }
      discard_report_autosave_authorized: {
        Args: { p_draft_key: string; p_organization_id: string }
        Returns: undefined
      }
      download_payroll_statement: {
        Args: {
          p_issue: boolean
          p_org: string
          p_prior: string
          p_request: string
          p_staff: string
          p_statement: string
        }
        Returns: Json
      }
      enable_mcp_import: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_kpi: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_master_edit: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_person_search: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_record_edit: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_record_read: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_report_transition: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_shift_cancel: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_shift_read: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      enable_mcp_shift_update: {
        Args: { p_conditions: Json; p_organization_id: string }
        Returns: undefined
      }
      finalize_mcp_reauth: {
        Args: { p_authorization_id: string }
        Returns: undefined
      }
      finalize_report_image_machine: {
        Args: { p_reservation: string }
        Returns: string
      }
      finalize_report_image_machine_recovery: {
        Args: { p_attempt: string; p_organization: string; p_report: string }
        Returns: string
      }
      finish_report_image_upload: {
        Args: { p_completed: boolean; p_reservation_id: string }
        Returns: undefined
      }
      get_attendance_v2_identity_onboarding: {
        Args: {
          p_intent_id: string
          p_organization_id: string
          p_purpose: string
          p_review_id: string
        }
        Returns: Json
      }
      get_attendance_v2_identity_setup_decision: {
        Args: { p_decision_id: string; p_organization_id: string }
        Returns: Json
      }
      get_backup_notification_recipients: {
        Args: { p_org_id?: string }
        Returns: {
          organization_id: string
          user_id: string
        }[]
      }
      get_client_assignment_permission_hints_authorized: {
        Args: { p_client_id: string; p_organization_id: string }
        Returns: {
          can_create_all_records: boolean
          role_names: string[]
          staff_id: string
          user_id: string
        }[]
      }
      get_database_capacity_status: { Args: never; Returns: Json }
      get_deleted_shift_sync_targets: {
        Args: { p_limit: number; p_org_id: string }
        Returns: Json
      }
      get_google_oauth_context: { Args: { p_org_id: string }; Returns: Json }
      get_google_sync_target: {
        Args: { p_org_id: string; p_shift_id: string }
        Returns: Json
      }
      get_invitation_preview: { Args: { p_code: string }; Returns: Json }
      get_mcp_business_alert_preferences: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_business_alert_status: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_import_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_kpi_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_kpi_source: {
        Args: { p_month: string; p_organization_id: string }
        Returns: Json
      }
      get_mcp_master_edit_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_master_edit_result: {
        Args: { p_organization_id: string; p_proposal: string }
        Returns: Json
      }
      get_mcp_master_edit_review: {
        Args: { p_proposal: string }
        Returns: Json
      }
      get_mcp_person_search_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_record: {
        Args: { p_organization_id: string; p_record_id: string }
        Returns: Json
      }
      get_mcp_record_edit_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_record_edit_result: {
        Args: { p_org: string; p_proposal: string }
        Returns: Json
      }
      get_mcp_record_edit_review: {
        Args: { p_proposal: string }
        Returns: Json
      }
      get_mcp_record_edit_template: {
        Args: { p_org: string; p_report: string }
        Returns: Json
      }
      get_mcp_record_quality_source: {
        Args: { p_organization_id: string; p_record_id: string }
        Returns: Json
      }
      get_mcp_record_read_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_report_remand_reason: {
        Args: { p_org: string; p_report: string }
        Returns: string
      }
      get_mcp_report_transition_batch_result: {
        Args: { p_batch: string; p_org: string }
        Returns: Json
      }
      get_mcp_report_transition_batch_review: {
        Args: { p_batch: string }
        Returns: Json
      }
      get_mcp_report_transition_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_report_transition_result: {
        Args: { p_org: string; p_proposal: string }
        Returns: Json
      }
      get_mcp_report_transition_review: {
        Args: { p_proposal: string }
        Returns: Json
      }
      get_mcp_self_staff_names: {
        Args: { p_organization_id: string }
        Returns: string[]
      }
      get_mcp_shift: {
        Args: { p_organization_id: string; p_shift_id: string }
        Returns: Json
      }
      get_mcp_shift_cancel_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_shift_cancel_proposal: {
        Args: { p_proposal_id: string }
        Returns: Json
      }
      get_mcp_shift_cancel_result: {
        Args: { p_organization_id: string; p_proposal_id: string }
        Returns: Json
      }
      get_mcp_shift_create_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_shift_create_proposal: {
        Args: { p_proposal_id: string }
        Returns: Json
      }
      get_mcp_shift_create_result: {
        Args: { p_organization_id: string; p_proposal_id: string }
        Returns: Json
      }
      get_mcp_shift_read_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_shift_update_batch: {
        Args: { p_batch_id: string }
        Returns: Json
      }
      get_mcp_shift_update_control: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      get_mcp_shift_update_proposal: {
        Args: { p_proposal_id: string }
        Returns: Json
      }
      get_mcp_shift_update_result: {
        Args: { p_organization_id: string; p_proposal_id: string }
        Returns: Json
      }
      get_mcp_shift_update_template: {
        Args: { p_organization_id: string; p_shift_id: string }
        Returns: Json
      }
      get_my_org_id: { Args: never; Returns: string }
      get_report_image_machine_attempt: {
        Args: { p_attempt: string; p_organization: string; p_report: string }
        Returns: string
      }
      has_attendance_total_access: { Args: { p_org: string }; Returns: boolean }
      has_attendance_v2_total_access: {
        Args: { p_org: string }
        Returns: boolean
      }
      is_org_admin: { Args: { _org_id: string }; Returns: boolean }
      is_org_member: { Args: { _org_id: string }; Returns: boolean }
      is_super_admin: { Args: never; Returns: boolean }
      issue_attendance_v2_ordinary_adjustment_csv: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_request_id: string
        }
        Returns: Json
      }
      issue_attendance_v2_ordinary_payroll_csv: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_request_id: string
        }
        Returns: Json
      }
      leave_organization_atomic: {
        Args: { p_org_id: string }
        Returns: undefined
      }
      list_attendance_v2_additional_identity_task_page: {
        Args: {
          p_after_id?: string
          p_after_stage?: string
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_additional_identity_tasks: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_allocation_claims: {
        Args: { p_after?: string; p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_allocation_value_claims: {
        Args: {
          p_after?: string
          p_close_case_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_allocation_value_policies: {
        Args: { p_after?: string; p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_assigned_close_cases: {
        Args: {
          p_after_case_id?: string
          p_after_lane?: string
          p_entry_only?: boolean
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_authority_reviews: {
        Args: { p_org: string }
        Returns: Json
      }
      list_attendance_v2_duty_orders: {
        Args: { p_day: string; p_org: string }
        Returns: Json
      }
      list_attendance_v2_duty_orders_page: {
        Args: {
          p_after?: string
          p_day: string
          p_org: string
          p_reverse?: boolean
        }
        Returns: Json
      }
      list_attendance_v2_identity_onboarding: {
        Args: { p_organization_id: string; p_purpose: string }
        Returns: Json
      }
      list_attendance_v2_manual_review_queue: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      list_attendance_v2_month_revision_months_page: {
        Args: { p_after_case_id?: string; p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_month_revisions: {
        Args: { p_organization_id: string; p_period_start: string }
        Returns: Json
      }
      list_attendance_v2_month_revisions_page: {
        Args: {
          p_after_case_id?: string
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      list_attendance_v2_multi_office_tasks: {
        Args: { p_org: string }
        Returns: Json
      }
      list_attendance_v2_multi_office_tasks_page: {
        Args: { p_after?: string; p_org: string; p_reverse?: boolean }
        Returns: Json
      }
      list_attendance_v2_multirate_offers: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_office_grant_tasks: {
        Args: {
          p_after_id?: string
          p_after_stage?: string
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_office_source_tasks: {
        Args: {
          p_after_id?: string
          p_after_stage?: string
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_ordinary_approval_tasks: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_ordinary_calculation_cases: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_ordinary_payroll_candidate_cases: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_ordinary_payroll_candidate_page: {
        Args: {
          p_anchor_case_id?: string
          p_direction?: string
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_ordinary_payroll_offers: {
        Args: { p_organization_id: string; p_period_start: string }
        Returns: Json
      }
      list_attendance_v2_ordinary_payroll_tasks: {
        Args: { p_organization_id: string; p_period_start: string }
        Returns: Json
      }
      list_attendance_v2_ordinary_rule_tasks: {
        Args: { p_after_id?: string; p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_ordinary_setup_tasks: {
        Args: {
          p_after_id?: string
          p_after_kind?: string
          p_after_stage?: string
          p_include_payroll?: boolean
          p_organization_id: string
        }
        Returns: Json
      }
      list_attendance_v2_own_comparisons: {
        Args: { p_grant: number; p_mode: number; p_org: string }
        Returns: Json
      }
      list_attendance_v2_payroll_item_master_cases: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_payroll_ordinary_value_cases: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_payroll_source_cases: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_payroll_trial_targets: { Args: never; Returns: Json }
      list_attendance_v2_pending_review_work_page: {
        Args: {
          p_after_case_id?: string
          p_organization_id: string
          p_period_start: string
          p_work_date?: string
        }
        Returns: Json
      }
      list_attendance_v2_review_deadlines: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_rule_history: {
        Args: {
          p_after_version?: number
          p_as_of?: string
          p_from: string
          p_grant_version: number
          p_organization_id: string
          p_until: string
        }
        Returns: Json
      }
      list_attendance_v2_rule_history_scopes: {
        Args: { p_after_grant?: number; p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_setting_comparison_selections: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_statement_offers: {
        Args: { p_org: string; p_probe: boolean }
        Returns: Json
      }
      list_attendance_v2_worker_binding_tasks: {
        Args: { p_after_id?: string; p_organization_id: string }
        Returns: Json
      }
      list_attendance_v2_workflow: { Args: { p_org: string }; Returns: Json }
      list_attendance_v2_workflow_page: {
        Args: { p_after?: string; p_org: string; p_reverse?: boolean }
        Returns: Json
      }
      list_attendance_v2_workflow_reissues: {
        Args: { p_org: string }
        Returns: Json
      }
      list_mcp_approval_queue: {
        Args: {
          p_end: string
          p_limit?: number
          p_offset?: number
          p_organization_id: string
          p_start: string
          p_status?: string
        }
        Returns: Json
      }
      list_mcp_record_correction_proposals: {
        Args: { p_limit?: number; p_offset?: number; p_org: string }
        Returns: Json
      }
      list_mcp_records: {
        Args: {
          p_client_id?: string
          p_end: string
          p_limit?: number
          p_offset?: number
          p_organization_id: string
          p_staff_id?: string
          p_start: string
          p_status?: string
        }
        Returns: Json
      }
      list_mcp_shifts: {
        Args: {
          p_client_id?: string
          p_end: string
          p_limit?: number
          p_offset?: number
          p_organization_id: string
          p_staff_id?: string
          p_start: string
          p_sync_status?: string
          p_unassigned?: boolean
        }
        Returns: Json
      }
      list_mcp_staff_availability: {
        Args: {
          p_client_id?: string
          p_end: string
          p_limit?: number
          p_offset?: number
          p_organization_id: string
          p_start: string
        }
        Returns: Json
      }
      list_mcp_unrecorded_shifts: {
        Args: {
          p_end: string
          p_limit?: number
          p_offset?: number
          p_organization_id: string
          p_start: string
        }
        Returns: Json
      }
      list_mcp_workspaces: {
        Args: never
        Returns: {
          id: string
          name: string
        }[]
      }
      load_report_autosave_authorized: {
        Args: { p_draft_key: string; p_organization_id: string }
        Returns: Json
      }
      manage_attendance_v2_work_limit: {
        Args: {
          p_action: string
          p_input: Json
          p_org: string
          p_ticket: string
        }
        Returns: Json
      }
      mark_google_calendar_sync_result: {
        Args: { p_failed: boolean; p_org_id: string }
        Returns: undefined
      }
      mark_shift_google_sync: {
        Args: {
          p_error: string
          p_event_id: string
          p_set_event_id: boolean
          p_shift_id: string
          p_status: string
        }
        Returns: undefined
      }
      mcp_access_token_hook: { Args: { event: Json }; Returns: Json }
      mcp_reauth_prepared: {
        Args: { p_authorization_id: string }
        Returns: boolean
      }
      mutate_organization_role_authorized: {
        Args: {
          p_action: string
          p_color: string
          p_name: string
          p_organization_id: string
          p_permissions: Json
          p_require_preset: boolean
          p_role_id: string
        }
        Returns: string
      }
      payroll_former_desk: {
        Args: {
          p_action: string
          p_day: string
          p_desk: string
          p_request: string
        }
        Returns: Json
      }
      prepare_attendance_v2_additional_identity_case: {
        Args: {
          p_organization_id: string
          p_source_id: string
          p_source_version: number
        }
        Returns: Json
      }
      prepare_attendance_v2_identity_onboarding: {
        Args: {
          p_organization_id: string
          p_source_id: string
          p_source_version: number
        }
        Returns: Json
      }
      prepare_attendance_v2_month_reseal: {
        Args: { p_organization_id: string; p_prior_case_id: string }
        Returns: Json
      }
      prepare_attendance_v2_office_grant_from_directory: {
        Args: {
          p_expected_account: number
          p_expected_assignment: number
          p_expected_authority: number
          p_expected_binding: number
          p_expected_incident?: number
          p_expected_issuer: number
          p_expected_mode: number
          p_office_id: string
          p_organization_id: string
          p_permission: string
          p_reason: string
          p_target_actor: string
          p_target_staff: string
          p_valid_from: string
          p_valid_until: string
        }
        Returns: Json
      }
      prepare_attendance_v2_office_settings_grant: {
        Args: {
          p_action: string
          p_office_id: string
          p_org_id: string
          p_permission: string
          p_reason: string
          p_replace_version: number
          p_target_actor_id: string
          p_target_staff_id: string
          p_valid_from: string
          p_valid_until: string
        }
        Returns: Json
      }
      prepare_mcp_master_edit: {
        Args: {
          p_changes: Json
          p_kind: string
          p_organization_id: string
          p_target_id: string
        }
        Returns: Json
      }
      prepare_mcp_reauth: {
        Args: { p_authorization_id: string; p_token_hash: string }
        Returns: undefined
      }
      prepare_mcp_record_edit: {
        Args: {
          p_changes?: Json
          p_expected_version: number
          p_org: string
          p_reason: string
          p_report: string
          p_values: Json
        }
        Returns: Json
      }
      prepare_mcp_report_transition: {
        Args: {
          p_expected_version: number
          p_org: string
          p_reason?: string
          p_report: string
          p_transition: string
        }
        Returns: Json
      }
      prepare_mcp_report_transition_batch: {
        Args: {
          p_org: string
          p_reason?: string
          p_records: Json
          p_transition: string
        }
        Returns: Json
      }
      prepare_mcp_shift_cancel: {
        Args: {
          p_operation: string
          p_organization_id: string
          p_reason: string
          p_shift_id: string
        }
        Returns: Json
      }
      prepare_mcp_shift_update: {
        Args: {
          p_end: string
          p_organization_id: string
          p_segments: Json
          p_shift_id: string
          p_start: string
        }
        Returns: Json
      }
      prepare_mcp_shift_update_batch: {
        Args: { p_items: Json; p_organization_id: string }
        Returns: Json
      }
      preview_attendance_v2_ordinary_payroll_trial: {
        Args: {
          p_candidate_hourly_yen: number
          p_case_id: string
          p_expected_close_version: number
          p_expected_rate_version: number
          p_organization_id: string
        }
        Returns: Json
      }
      probe_attendance_v2_multirate_candidate: {
        Args: { p_close_case_id: string; p_organization_id: string }
        Returns: Json
      }
      probe_attendance_v2_statement: {
        Args: { p_case: string; p_org: string }
        Returns: boolean
      }
      propose_attendance_v2_holiday_calendar: {
        Args: {
          p_adjustments: Json
          p_days: Json
          p_expected_head: string
          p_grant_version: number
          p_organization_id: string
          p_period_from: string
          p_period_until: string
          p_reason: string
        }
        Returns: string
      }
      propose_attendance_v2_holiday_calendar_with_schedule: {
        Args: {
          p_adjustments: Json
          p_days: Json
          p_expected_head: string
          p_expected_schedule_pin: string
          p_grant_version: number
          p_organization_id: string
          p_period_from: string
          p_period_until: string
          p_reason: string
        }
        Returns: string
      }
      propose_attendance_v2_ordinary_rule: {
        Args: {
          p_case_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      propose_attendance_v2_schedule: {
        Args: {
          p_expected_previous?: string
          p_grant_version: number
          p_organization_id: string
          p_source_pin: string
          p_work_date: string
        }
        Returns: string
      }
      propose_attendance_v2_schedule_no_assignment: {
        Args: {
          p_absence_pin: string
          p_expected_previous?: string
          p_grant_version: number
          p_organization_id: string
          p_reason: string
          p_work_date: string
        }
        Returns: string
      }
      propose_mcp_shift_change: {
        Args: {
          p_end: string
          p_organization_id: string
          p_shift_id: string
          p_staff_id: string
          p_start: string
        }
        Returns: Json
      }
      propose_mcp_shift_create: {
        Args: {
          p_client_id: string
          p_end: string
          p_organization_id: string
          p_staff_id: string
          p_start: string
        }
        Returns: Json
      }
      read_attendance_access: {
        Args: { p_org: string; p_staff?: string }
        Returns: Json
      }
      read_attendance_group_total: {
        Args: { p_operation: string; p_org: string; p_release: string }
        Returns: Json
      }
      read_attendance_internal: {
        Args: {
          p_author_only?: boolean
          p_end: string
          p_org: string
          p_staff?: string
          p_start: string
        }
        Returns: Json
      }
      read_attendance_own_closes: {
        Args: { p_before?: string; p_org: string }
        Returns: Json
      }
      read_attendance_recalculation: {
        Args: {
          p_day?: string
          p_effect?: string
          p_org: string
          p_staff?: string
        }
        Returns: Json
      }
      read_attendance_settings: { Args: { p_org: string }; Returns: Json }
      read_attendance_v2_additional_identity_case: {
        Args: { p_case_id: string; p_organization_id: string; p_stage: string }
        Returns: Json
      }
      read_attendance_v2_allocation_claim: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_allocation_value_candidate: {
        Args: {
          p_claim_id: string
          p_close_case_id: string
          p_organization_id: string
        }
        Returns: Json
      }
      read_attendance_v2_allocation_value_policy: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_correction: {
        Args: { p_kind: string; p_review_key: string }
        Returns: Json
      }
      read_attendance_v2_external_payroll_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_external_payroll_result: {
        Args: { p_organization_id: string; p_result_id: string }
        Returns: Json
      }
      read_attendance_v2_external_work_navigation: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_external_work_own_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_external_work_review_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_formal_mode_inbox: {
        Args: { p_org_id: string }
        Returns: Json
      }
      read_attendance_v2_group_total: {
        Args: { p_operation: string; p_org: string; p_release: string }
        Returns: Json
      }
      read_attendance_v2_holiday_calendar: {
        Args: {
          p_organization_id: string
          p_period_from: string
          p_period_until: string
        }
        Returns: Json
      }
      read_attendance_v2_holiday_calendar_admission: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_identity_impact: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_leave_application: {
        Args: { p_org: string; p_ticket: string }
        Returns: Json
      }
      read_attendance_v2_manual_grant_decision: {
        Args: { p_decision_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_manual_initial_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_manual_review_day: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_manual_revision: {
        Args: {
          p_case_id?: string
          p_organization_id: string
          p_work_date?: string
        }
        Returns: Json
      }
      read_attendance_v2_month_close_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_month_reopen: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_month_revision_entry: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_multi_office_totals: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_multirate_candidate: {
        Args: { p_close_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_multirate_offer: {
        Args: { p_offer_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_multirate_visit_basis: {
        Args: { p_close_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_nonwork_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_office_grant_prepare_directory: {
        Args: {
          p_after_staff?: string
          p_office_id?: string
          p_organization_id: string
        }
        Returns: Json
      }
      read_attendance_v2_office_source_selection: {
        Args: { p_office_id: string; p_on_date: string; p_org_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_adjustment: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_approval_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_calculation_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_payroll: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_payroll_candidate_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_payroll_revision: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_payroll_setup: {
        Args: {
          p_decision_id: string
          p_lane: string
          p_organization_id: string
        }
        Returns: Json
      }
      read_attendance_v2_ordinary_payroll_trial: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_ordinary_rule_task: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_own_approved_day_intervals: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_work_date: string
        }
        Returns: Json
      }
      read_attendance_v2_own_confirmed_schedule: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      read_attendance_v2_own_correction_admission: {
        Args: { p_organization_id: string }
        Returns: boolean
      }
      read_attendance_v2_own_current_schedule: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      read_attendance_v2_own_holiday_calendar: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      read_attendance_v2_own_manual_daily_comparison: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_work_date: string
        }
        Returns: Json
      }
      read_attendance_v2_own_month_closure_status: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      read_attendance_v2_own_month_progress: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      read_attendance_v2_own_statement: {
        Args: {
          p_grant: number
          p_mode: number
          p_month?: string
          p_org: string
        }
        Returns: Json
      }
      read_attendance_v2_own_visit_duty_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_own_visit_month: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
        }
        Returns: Json
      }
      read_attendance_v2_own_visit_reference_day: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_work_date: string
        }
        Returns: Json
      }
      read_attendance_v2_payroll_item_master_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_payroll_ordinary_value_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_payroll_source_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_payroll_verification: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_pending_review_entry: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_period_progress: {
        Args: { p_case: string; p_org: string }
        Returns: Json
      }
      read_attendance_v2_privilege_bootstrap: {
        Args: { p_case_id: string; p_org_id: string }
        Returns: Json
      }
      read_attendance_v2_privilege_bootstrap_setup: {
        Args: { p_case_id: string; p_org_id: string }
        Returns: Json
      }
      read_attendance_v2_published_comparison: {
        Args: {
          p_decision: string
          p_grant: number
          p_mode: number
          p_org: string
        }
        Returns: Json
      }
      read_attendance_v2_punch_correction: {
        Args: {
          p_day: string
          p_decision: string
          p_grant: number
          p_mode: number
          p_org: string
        }
        Returns: Json
      }
      read_attendance_v2_punch_day: {
        Args: {
          p_decision: string
          p_grant: number
          p_mode: number
          p_org: string
        }
        Returns: Json
      }
      read_attendance_v2_punch_permit: {
        Args: { p_grant: number; p_mode: number; p_org: string }
        Returns: string
      }
      read_attendance_v2_rule_history_evidence: {
        Args: {
          p_grant_version: number
          p_organization_id: string
          p_rule_version: number
        }
        Returns: Json
      }
      read_attendance_v2_rule_history_version: {
        Args: {
          p_grant_version: number
          p_organization_id: string
          p_rule_version: number
        }
        Returns: Json
      }
      read_attendance_v2_schedule_admission: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_schedule_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_schedule_no_assignment_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_self_actual_source_day: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_work_date: string
        }
        Returns: Json
      }
      read_attendance_v2_self_context: {
        Args: { p_organization_id: string; p_projection: string }
        Returns: Json
      }
      read_attendance_v2_self_month_heads: {
        Args: {
          p_end_date: string
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_start_date: string
        }
        Returns: Json
      }
      read_attendance_v2_self_month_snapshot: {
        Args: {
          p_end_date: string
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_start_date: string
        }
        Returns: Json
      }
      read_attendance_v2_self_verified_actuals: {
        Args: {
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_period_start: string
          p_work_date?: string
        }
        Returns: Json
      }
      read_attendance_v2_self_verified_actuals_admission: {
        Args: { p_organization_id: string; p_period_start?: string }
        Returns: Json
      }
      read_attendance_v2_setting_comparison_head: {
        Args: {
          p_on_date: string
          p_organization_id: string
          p_selection: number
        }
        Returns: Json
      }
      read_attendance_v2_setting_comparison_value: {
        Args: {
          p_on_date: string
          p_organization_id: string
          p_selection: number
        }
        Returns: Json
      }
      read_attendance_v2_statement: {
        Args: { p_case: string; p_org: string }
        Returns: Json
      }
      read_attendance_v2_stopped_history: {
        Args: { p_org_id: string }
        Returns: Json
      }
      read_attendance_v2_visit_duty_navigation: {
        Args: { p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_visit_duty_review_day: {
        Args: { p_organization_id: string; p_work_date: string }
        Returns: Json
      }
      read_attendance_v2_visit_duty_review_page: {
        Args: {
          p_after?: string
          p_organization_id: string
          p_work_date: string
        }
        Returns: Json
      }
      read_attendance_v2_visit_revision: {
        Args: { p_day: string; p_org: string }
        Returns: Json
      }
      read_attendance_v2_work_warnings: {
        Args: { p_org: string }
        Returns: Json
      }
      read_attendance_v2_worker_binding_case: {
        Args: { p_case_id: string; p_organization_id: string }
        Returns: Json
      }
      read_attendance_v2_workflow_evidence: {
        Args: {
          p_decision: string
          p_grant: number
          p_mode: number
          p_org: string
        }
        Returns: Json
      }
      read_attendance_work: {
        Args: {
          p_as_employee: boolean
          p_end: string
          p_filter?: string
          p_group?: string
          p_org: string
          p_page?: number
          p_selected?: string
          p_start: string
        }
        Returns: Json
      }
      read_attendance_work_receipts: {
        Args: { p_org: string; p_requests: string[] }
        Returns: Json
      }
      read_attendance_work_settings: { Args: { p_org: string }; Returns: Json }
      read_audit_archive: {
        Args: { p_cursor?: Json; p_run: string }
        Returns: Json
      }
      read_audit_verification_snapshot: {
        Args: { p_cursor?: Json; p_run: string }
        Returns: Json
      }
      read_mcp_attendance_review: {
        Args: {
          p_organization_id: string
          p_purpose: string
          p_resource_id: string
        }
        Returns: Json
      }
      read_payroll_register: {
        Args: { p_month: string; p_org: string }
        Returns: Json
      }
      read_payroll_statements: {
        Args: { p_former: boolean; p_month: string; p_org: string }
        Returns: Json
      }
      read_payroll_target: {
        Args: {
          p_contract: string
          p_end: string
          p_org: string
          p_staff: string
          p_start: string
        }
        Returns: Json
      }
      read_payroll_terms: { Args: { p_org: string }; Returns: Json }
      read_report_image_machine_recovery_intent: { Args: never; Returns: Json }
      recompute_audit_v1_snapshot: {
        Args: {
          p_datestyle: string
          p_ids: string[]
          p_run: string
          p_timezone: string
        }
        Returns: Json
      }
      record_attendance_event: {
        Args: {
          p_as_employee: boolean
          p_command: Json
          p_day: string
          p_org: string
          p_pin: string
          p_request: string
          p_staff: string
        }
        Returns: Json
      }
      record_attendance_visit_claim: {
        Args: {
          p_billed: number
          p_burden: number
          p_day: string
          p_org: string
          p_pin: string
          p_reason: string
          p_report: string
          p_request: string
          p_staff: string
        }
        Returns: Json
      }
      refresh_shift_staffs: { Args: { p_shift_id: string }; Returns: undefined }
      refresh_shift_title: { Args: { p_shift_id: string }; Returns: undefined }
      register_attendance_v2_identity_onboarding: {
        Args: {
          p_intent_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: boolean
      }
      register_attendance_v2_ordinary_payroll_setup: {
        Args: {
          p_decision_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: Json
      }
      register_attendance_v2_privilege_bootstrap: {
        Args: {
          p_case_id: string
          p_org_id: string
          p_review_id: string
          p_token: string
        }
        Returns: Json
      }
      register_attendance_v2_privilege_bootstrap_setup: {
        Args: {
          p_case_id: string
          p_org_id: string
          p_review_id: string
          p_token: string
        }
        Returns: Json
      }
      reissue_attendance_v2_workflow: {
        Args: { p_org: string; p_ticket: string }
        Returns: Json
      }
      remove_report_shift_link: {
        Args: { p_org_id: string; p_report_id: string; p_shift_id: string }
        Returns: undefined
      }
      reorder_staffs_authorized: {
        Args: { p_organization_id: string; p_staff_ids: string[] }
        Returns: undefined
      }
      replace_client_assignments_authorized: {
        Args: {
          p_client_id: string
          p_distances?: Json
          p_organization_id: string
          p_staff_ids: string[]
        }
        Returns: undefined
      }
      replace_client_assignments_with_costs_authorized: {
        Args: {
          p_client_id: string
          p_costs: Json
          p_organization_id: string
          p_staff_ids: string[]
        }
        Returns: undefined
      }
      replace_generated_shift_segments_atomic: {
        Args: { p_segments: Json; p_shift_id: string }
        Returns: undefined
      }
      replace_pattern_segments_atomic: {
        Args: { p_pattern_id: string; p_segments: Json }
        Returns: undefined
      }
      replace_pattern_staffs_atomic: {
        Args: { p_pattern_id: string; p_staff_ids: string[] }
        Returns: undefined
      }
      replace_shift_segments: {
        Args: { p_org_id: string; p_segments: Json; p_shift_id: string }
        Returns: undefined
      }
      replace_shift_staffs_atomic: {
        Args: { p_shift_id: string; p_staff_ids: string[] }
        Returns: undefined
      }
      request_attendance_v2_multi_office: {
        Args: { p_case: string; p_day: string; p_org: string }
        Returns: boolean
      }
      request_attendance_v2_punch_correction: {
        Args: {
          p_day: string
          p_decision: string
          p_grant: number
          p_mode: number
          p_org: string
          p_pin: string
          p_reason: string
          p_request: string
          p_until_second: number
        }
        Returns: boolean
      }
      request_own_account_deletion:
        | { Args: { p_retention_basis: string }; Returns: undefined }
        | {
            Args: { p_reauth_token: string; p_retention_basis: string }
            Returns: undefined
          }
      request_report_deletion: {
        Args: { p_org_id: string; p_reason: string; p_report_id: string }
        Returns: string
      }
      rerun_attendance_calculation: {
        Args: {
          p_day: string
          p_effect: string
          p_org: string
          p_request: string
          p_staff: string
        }
        Returns: Json
      }
      reserve_password_reset_request: {
        Args: { p_email_hash: string; p_ip_hash: string }
        Returns: boolean
      }
      reserve_report_image_machine: {
        Args: { p_organization: string; p_report: string }
        Returns: string
      }
      reserve_report_image_machine_attempt: {
        Args: { p_attempt: string; p_organization: string; p_report: string }
        Returns: string
      }
      reserve_report_image_upload: {
        Args: { p_report_id: string }
        Returns: string
      }
      restore_reports_authorized: {
        Args: { p_organization_id: string; p_report_ids: string[] }
        Returns: undefined
      }
      retime_shift_atomic: {
        Args: {
          p_end_at: string
          p_expected: string
          p_org_id: string
          p_shift_id: string
          p_start_at: string
        }
        Returns: string
      }
      retrieve_attendance_v2_ordinary_adjustment_csv: {
        Args: {
          p_case_id: string
          p_issuance_id: string
          p_organization_id: string
          p_request_id: string
        }
        Returns: Json
      }
      retrieve_attendance_v2_ordinary_payroll_csv: {
        Args: {
          p_case_id: string
          p_issuance_id: string
          p_organization_id: string
          p_request_id: string
        }
        Returns: Json
      }
      review_attendance_internal: {
        Args: {
          p_command: Json
          p_org: string
          p_pin: string
          p_record: string
          p_request: string
          p_staff: string
        }
        Returns: Json
      }
      review_attendance_v2_duty_estimate: {
        Args: {
          p_action: string
          p_begin?: number
          p_day: string
          p_expected?: string
          p_finish?: number
          p_only_gap?: boolean
          p_org: string
          p_request?: string
        }
        Returns: Json
      }
      review_attendance_v2_duty_order: {
        Args: {
          p_action: string
          p_expected_revision: number
          p_order: string
          p_org: string
          p_request: string
        }
        Returns: Json
      }
      review_attendance_v2_external_work_day: {
        Args: {
          p_declaration_id: string
          p_grant: number
          p_mode: number
          p_organization_id: string
          p_outcome: string
          p_reason: string
          p_request_id: string
          p_work_date: string
        }
        Returns: Json
      }
      review_attendance_v2_formal_mode_confirmation: {
        Args: { p_decision_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_formal_mode_decision: {
        Args: { p_decision_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_identity_onboarding: {
        Args: {
          p_independent_basis_id: string
          p_intent_id: string
          p_organization_id: string
          p_reauth_token: string
          p_review_id: string
        }
        Returns: boolean
      }
      review_attendance_v2_multi_office: {
        Args: {
          p_action: string
          p_expected: string
          p_org: string
          p_task: string
        }
        Returns: Json
      }
      review_attendance_v2_office_settings_grant: {
        Args: { p_case_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_office_source_selection: {
        Args: { p_decision_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_privilege_office_decision: {
        Args: { p_decision_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_rate_documents: {
        Args: {
          p_action: string
          p_heads: number[]
          p_org: string
          p_pins: string[]
          p_resources: string[]
        }
        Returns: Json
      }
      review_attendance_v2_setup_initial_responsible: {
        Args: { p_decision_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_setup_mode_decision: {
        Args: { p_decision_id: string; p_org_id: string }
        Returns: Json
      }
      review_attendance_v2_terminal_punch: {
        Args: {
          p_action: string
          p_decision: string
          p_event?: string
          p_grant: number
          p_kind?: string
          p_mode: number
          p_org: string
          p_token?: string
        }
        Returns: Json
      }
      review_attendance_v2_visit_duty_day: {
        Args: {
          p_declaration_id: string
          p_expected_source_pin: string
          p_grant_version: number
          p_mode_version: number
          p_organization_id: string
          p_outcome: string
          p_reason?: string
          p_request_id: string
          p_work_date: string
        }
        Returns: Json
      }
      review_attendance_v2_visit_gate: {
        Args: {
          p_action: string
          p_day: string
          p_input: Json
          p_org: string
          p_ticket: string
        }
        Returns: Json
      }
      review_attendance_v2_visit_punch: {
        Args: {
          p_action: string
          p_day: string
          p_expected?: string
          p_org: string
        }
        Returns: Json
      }
      run_mcp_business_alerts: { Args: never; Returns: number }
      save_generated_shift_atomic: {
        Args: { p_org_id: string; p_payload: Json; p_shift_id: string }
        Returns: string
      }
      save_internal_work_idempotent: {
        Args: {
          p_end_at: string
          p_idempotency_key: string
          p_note: string
          p_organization_id: string
          p_staff_id: string
          p_start_at: string
          p_title: string
          p_work_hours: number
          p_work_type: string
        }
        Returns: Json
      }
      save_payroll_former_window: {
        Args: {
          p_employment: number
          p_from: string
          p_org: string
          p_previous: string
          p_request: string
          p_staff: string
          p_until: string
        }
        Returns: Json
      }
      save_payroll_materials: {
        Args: {
          p_basis: string
          p_contract: string
          p_end: string
          p_facts: Json
          p_org: string
          p_previous: string
          p_request: string
          p_staff: string
          p_start: string
        }
        Returns: Json
      }
      save_payroll_terms: {
        Args: {
          p_contract: string
          p_from: string
          p_org: string
          p_policy: Json
          p_previous: string
          p_reason: string
          p_request: string
          p_staff: string
          p_until: string
        }
        Returns: Json
      }
      save_report_atomic: {
        Args: {
          p_actual_service_type_id?: string
          p_actual_staffs?: Json
          p_client_id: string
          p_end_at: string
          p_organization_id: string
          p_report_id: string
          p_segment_id: string
          p_session_id?: string
          p_shift_id: string
          p_start_at: string
          p_status: string
          p_values: Json
        }
        Returns: string
      }
      save_report_atomic_v2: {
        Args: {
          p_actual_service_type_id?: string
          p_actual_staffs?: Json
          p_client_id: string
          p_end_at: string
          p_organization_id: string
          p_report_id: string
          p_segment_id: string
          p_session_id?: string
          p_shift_id: string
          p_start_at: string
          p_status: string
          p_values: Json
        }
        Returns: string
      }
      save_report_autosave_authorized: {
        Args: {
          p_autosave_revision: number
          p_base_content_revision: number
          p_client_id: string
          p_draft_key: string
          p_organization_id: string
          p_payload: Json
          p_report_id: string
        }
        Returns: Json
      }
      save_report_versioned: {
        Args: {
          p_actual_service_type_id?: string
          p_actual_staffs?: Json
          p_client_id: string
          p_correction_reason?: string
          p_end_at: string
          p_expected_version: number
          p_idempotency_key: string
          p_organization_id: string
          p_report_id: string
          p_segment_id: string
          p_session_id?: string
          p_shift_id: string
          p_start_at: string
          p_status: string
          p_values: Json
        }
        Returns: Json
      }
      save_shift_pattern_atomic: {
        Args: { p_org_id: string; p_pattern_id: string; p_payload: Json }
        Returns: string
      }
      search_mcp_people: {
        Args: {
          p_kind: string
          p_limit?: number
          p_name: string
          p_offset?: number
          p_organization_id: string
        }
        Returns: Json
      }
      set_attendance_office: {
        Args: {
          p_confirm_employer: boolean
          p_enabled: boolean
          p_manual_approval: boolean
          p_org: string
          p_version: number
        }
        Returns: number
      }
      set_attendance_permissions: {
        Args: {
          p_member: string
          p_org: string
          p_permissions: Json
          p_version: number
        }
        Returns: number
      }
      set_attendance_staff: {
        Args: {
          p_binding_version: number
          p_confirm_binding: boolean
          p_ends_before: string
          p_excluded: boolean
          p_group: string
          p_org: string
          p_payroll_excluded: boolean
          p_rehire: boolean
          p_staff: string
          p_starts_on: string
          p_version: number
        }
        Returns: number
      }
      set_attendance_work_settings: {
        Args: {
          p_command: Json
          p_org: string
          p_pin: string
          p_request: string
        }
        Returns: Json
      }
      set_mcp_business_alert_preferences: {
        Args: {
          p_enabled: boolean
          p_frequency: string
          p_organization_id: string
          p_pending_reports: boolean
          p_unassigned_shifts: boolean
        }
        Returns: undefined
      }
      set_mcp_shift_create_control: {
        Args: {
          p_conditions: Json
          p_enabled: boolean
          p_organization_id: string
        }
        Returns: undefined
      }
      soft_delete_organization: { Args: { p_org_id: string }; Returns: string }
      soft_delete_reports_authorized: {
        Args: {
          p_organization_id: string
          p_reason: string
          p_report_ids: string[]
        }
        Returns: Json
      }
      soft_delete_shifts_atomic: {
        Args: {
          p_org_id: string
          p_reason: string
          p_retention_until: string
          p_shift_ids: string[]
          p_sync_status: string
        }
        Returns: number
      }
      soft_delete_staff_authorized: {
        Args: {
          p_organization_id: string
          p_reason: string
          p_staff_id: string
        }
        Returns: undefined
      }
      start_attendance_v2_office_source_offer: {
        Args: { p_offer_id: string; p_organization_id: string }
        Returns: Json
      }
      start_attendance_v2_ordinary_offer: {
        Args: { p_offer_id: string; p_organization_id: string }
        Returns: Json
      }
      start_attendance_v2_ordinary_payroll_offer: {
        Args: { p_offer_id: string; p_organization_id: string }
        Returns: Json
      }
      submit_attendance_v2_external_work_day: {
        Args: {
          p_expected_head: string
          p_intervals: Json
          p_kind: string
          p_mode: number
          p_organization_id: string
          p_request_id: string
          p_revision_reason: string
          p_submit_grant: number
          p_view_grant: number
          p_work_date: string
        }
        Returns: Json
      }
      submit_attendance_v2_manual_initial_day: {
        Args: {
          p_binding_version: number
          p_confirm_complete: boolean
          p_grant_version: number
          p_intervals: Json
          p_mode_version: number
          p_organization_id: string
          p_request_id: string
          p_selection_head_version: number
          p_selection_revision: number
          p_work_date: string
        }
        Returns: Json
      }
      submit_attendance_v2_visit_duty_day: {
        Args: {
          p_complete: boolean
          p_expected_head?: string
          p_expected_source_pin: string
          p_intervals: Json
          p_kind: string
          p_mode_version: number
          p_organization_id: string
          p_reason: string
          p_request_id: string
          p_submit_grant: number
          p_view_grant: number
          p_work_date: string
        }
        Returns: Json
      }
      submit_attendance_v2_visit_extension: {
        Args: {
          p_complete: boolean
          p_expected_head?: string
          p_expected_source_pin: string
          p_extensions: Json
          p_intervals: Json
          p_kind: string
          p_mode_version: number
          p_organization_id: string
          p_reason: string
          p_request_id: string
          p_submit_grant: number
          p_view_grant: number
          p_work_date: string
        }
        Returns: Json
      }
      submit_mcp_batch_candidates: {
        Args: { p_items: Json; p_organization_id: string }
        Returns: Json
      }
      submit_mcp_candidate: {
        Args: {
          p_organization_id: string
          p_payload: Json
          p_source_file_name: string
        }
        Returns: string
      }
      sync_attendance_v2_punch: {
        Args: {
          p_decision: string
          p_event: string
          p_grant: number
          p_kind: string
          p_mode: number
          p_occurred_ms: number
          p_org: string
        }
        Returns: Json
      }
      transfer_owner_atomic: {
        Args: {
          p_current_owner_id: string
          p_new_owner_id: string
          p_org_id: string
        }
        Returns: undefined
      }
      transition_reports_authorized: {
        Args: {
          p_organization_id: string
          p_report_ids: string[]
          p_transition: string
        }
        Returns: undefined
      }
      update_google_connection_health: {
        Args: { p_error_code: string; p_org_id: string; p_status: string }
        Returns: undefined
      }
      update_organization_setting: {
        Args: { p_org_id: string; p_setting: string; p_value: string }
        Returns: undefined
      }
      update_shift_with_segments_atomic: {
        Args: {
          p_org_id: string
          p_segments: Json
          p_shift_id: string
          p_update: Json
        }
        Returns: {
          id: string
          organization_id: string
        }[]
      }
      upsert_client_form_authorized: {
        Args: { p_client_id: string; p_organization_id: string; p_schema: Json }
        Returns: undefined
      }
      upsert_shift_assignments_atomic: {
        Args: { p_client_id: string; p_org_id: string; p_staff_ids: string[] }
        Returns: undefined
      }
      write_attendance_v2_correction: {
        Args: {
          p_assignment_version: number
          p_candidate_key: string
          p_control_version: number
          p_expected_version: number
          p_grant_version: number
          p_mode_version: number
          p_operation: string
          p_reason: string
          p_request_id: string
          p_review_key: string
          p_view_grant_version: number
        }
        Returns: Json
      }
      write_attendance_v2_manual_review_day: {
        Args: {
          p_approve_grant_version: number
          p_case_id: string
          p_expected_decision_version?: number
          p_mode_version: number
          p_operation: string
          p_organization_id: string
          p_policy_version: number
          p_reason?: string
          p_request_id: string
          p_source_revision: number
          p_view_grant_version: number
        }
        Returns: Json
      }
      write_attendance_v2_manual_revision: {
        Args: {
          p_action: string
          p_case_id?: string
          p_confirm_complete?: boolean
          p_expected: Json
          p_intervals?: Json
          p_organization_id: string
          p_reason?: string
          p_request_id: string
          p_work_date?: string
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
