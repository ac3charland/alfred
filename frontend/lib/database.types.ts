export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      classification_corrections: {
        Row: {
          captured_text: string
          chosen_value: string | null
          created_at: string
          direction: string
          field: string
          guessed_value: string | null
          id: string
          item_id: string | null
          model: string
          prompt_version: number
          provider: string
        }
        Insert: {
          captured_text: string
          chosen_value?: string | null
          created_at?: string
          direction: string
          field: string
          guessed_value?: string | null
          id?: string
          item_id?: string | null
          model: string
          prompt_version: number
          provider: string
        }
        Update: {
          captured_text?: string
          chosen_value?: string | null
          created_at?: string
          direction?: string
          field?: string
          guessed_value?: string | null
          id?: string
          item_id?: string | null
          model?: string
          prompt_version?: number
          provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "classification_corrections_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "classification_corrections_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
        ]
      }
      code_items: {
        Row: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          created_at: string
          done_at: string | null
          epic_id: string
          factory_state: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url: string | null
          item_id: string
          lane: Database["public"]["Enums"]["code_lane"]
          priority: number
          priority_rev: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          requires_refinement: boolean
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          updated_at: string
        }
        Insert: {
          blocked_from?:
            | Database["public"]["Enums"]["code_factory_state"]
            | null
          blocked_reason?: string | null
          created_at?: string
          done_at?: string | null
          epic_id: string
          factory_state?: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url?: string | null
          item_id: string
          lane?: Database["public"]["Enums"]["code_lane"]
          priority?: number
          priority_rev?: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url?: string | null
          requires_refinement?: boolean
          spec_markdown?: string | null
          spec_path?: string | null
          spec_sha?: string | null
          updated_at?: string
        }
        Update: {
          blocked_from?:
            | Database["public"]["Enums"]["code_factory_state"]
            | null
          blocked_reason?: string | null
          created_at?: string
          done_at?: string | null
          epic_id?: string
          factory_state?: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url?: string | null
          item_id?: string
          lane?: Database["public"]["Enums"]["code_lane"]
          priority?: number
          priority_rev?: number
          project_id?: string
          ref?: string
          ref_number?: number
          refinement_pr_url?: string | null
          requires_refinement?: boolean
          spec_markdown?: string | null
          spec_path?: string | null
          spec_sha?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "code_items_epic_id_fkey"
            columns: ["epic_id"]
            isOneToOne: false
            referencedRelation: "epics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "code_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "code_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "code_items_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      code_sessions: {
        Row: {
          base_sha: string | null
          builder_sha: string | null
          cache_read_tokens: number | null
          cache_write_tokens: number | null
          configured_model: string | null
          cost_usd: number | null
          effort_level: string | null
          human_commits_after_open: number | null
          input_tokens: number | null
          launch_lane: string | null
          model: string | null
          output_tokens: number | null
          pr_closed_at: string | null
          pr_merged_at: string | null
          pr_number: number | null
          pr_opened_at: string | null
          pr_state: string | null
          prompt: string | null
          prompt_source: string | null
          recorded_at: string | null
          ref: string | null
          refreshed_at: string
          repo: string
          served_model: string | null
          session_created_at: string | null
          session_id: string
          session_record: Json | null
          skills: Json
          spec_blob_sha: string | null
          spec_path: string | null
          status: string | null
          subagent_count: number | null
          title: string | null
          usage_by_model: Json | null
          warnings: string[]
        }
        Insert: {
          base_sha?: string | null
          builder_sha?: string | null
          cache_read_tokens?: number | null
          cache_write_tokens?: number | null
          configured_model?: string | null
          cost_usd?: number | null
          effort_level?: string | null
          human_commits_after_open?: number | null
          input_tokens?: number | null
          launch_lane?: string | null
          model?: string | null
          output_tokens?: number | null
          pr_closed_at?: string | null
          pr_merged_at?: string | null
          pr_number?: number | null
          pr_opened_at?: string | null
          pr_state?: string | null
          prompt?: string | null
          prompt_source?: string | null
          recorded_at?: string | null
          ref?: string | null
          refreshed_at?: string
          repo: string
          served_model?: string | null
          session_created_at?: string | null
          session_id: string
          session_record?: Json | null
          skills?: Json
          spec_blob_sha?: string | null
          spec_path?: string | null
          status?: string | null
          subagent_count?: number | null
          title?: string | null
          usage_by_model?: Json | null
          warnings?: string[]
        }
        Update: {
          base_sha?: string | null
          builder_sha?: string | null
          cache_read_tokens?: number | null
          cache_write_tokens?: number | null
          configured_model?: string | null
          cost_usd?: number | null
          effort_level?: string | null
          human_commits_after_open?: number | null
          input_tokens?: number | null
          launch_lane?: string | null
          model?: string | null
          output_tokens?: number | null
          pr_closed_at?: string | null
          pr_merged_at?: string | null
          pr_number?: number | null
          pr_opened_at?: string | null
          pr_state?: string | null
          prompt?: string | null
          prompt_source?: string | null
          recorded_at?: string | null
          ref?: string | null
          refreshed_at?: string
          repo?: string
          served_model?: string | null
          session_created_at?: string | null
          session_id?: string
          session_record?: Json | null
          skills?: Json
          spec_blob_sha?: string | null
          spec_path?: string | null
          status?: string | null
          subagent_count?: number | null
          title?: string | null
          usage_by_model?: Json | null
          warnings?: string[]
        }
        Relationships: []
      }
      comm_accounts: {
        Row: {
          created_at: string
          cursor: Json | null
          enabled: boolean
          expected_interval_seconds: number
          home: string
          id: string
          key: string
          kind: Database["public"]["Enums"]["comm_account_kind"]
          label: string
          last_error: string | null
          last_error_at: string | null
          last_seen_at: string | null
          owner_handles: string[]
        }
        Insert: {
          created_at?: string
          cursor?: Json | null
          enabled?: boolean
          expected_interval_seconds?: number
          home: string
          id?: string
          key: string
          kind: Database["public"]["Enums"]["comm_account_kind"]
          label: string
          last_error?: string | null
          last_error_at?: string | null
          last_seen_at?: string | null
          owner_handles?: string[]
        }
        Update: {
          created_at?: string
          cursor?: Json | null
          enabled?: boolean
          expected_interval_seconds?: number
          home?: string
          id?: string
          key?: string
          kind?: Database["public"]["Enums"]["comm_account_kind"]
          label?: string
          last_error?: string | null
          last_error_at?: string | null
          last_seen_at?: string | null
          owner_handles?: string[]
        }
        Relationships: []
      }
      comm_classifier_health: {
        Row: {
          id: number
          last_error: string | null
          last_error_at: string | null
          last_run_at: string | null
          last_success_at: string | null
        }
        Insert: {
          id?: number
          last_error?: string | null
          last_error_at?: string | null
          last_run_at?: string | null
          last_success_at?: string | null
        }
        Update: {
          id?: number
          last_error?: string | null
          last_error_at?: string | null
          last_run_at?: string | null
          last_success_at?: string | null
        }
        Relationships: []
      }
      comm_corrections: {
        Row: {
          account_label: string
          body_excerpt: string | null
          chosen_tier: Database["public"]["Enums"]["comm_tier"]
          created_at: string
          created_version: number
          id: string
          kind: string
          message_id: string | null
          model_tier: Database["public"]["Enums"]["comm_tier"] | null
          pruned_at: string | null
          pruned_version: number | null
          purged_at: string | null
          sender_handle: string
          sender_name: string | null
          subject: string | null
        }
        Insert: {
          account_label: string
          body_excerpt?: string | null
          chosen_tier: Database["public"]["Enums"]["comm_tier"]
          created_at?: string
          created_version: number
          id?: string
          kind: string
          message_id?: string | null
          model_tier?: Database["public"]["Enums"]["comm_tier"] | null
          pruned_at?: string | null
          pruned_version?: number | null
          purged_at?: string | null
          sender_handle: string
          sender_name?: string | null
          subject?: string | null
        }
        Update: {
          account_label?: string
          body_excerpt?: string | null
          chosen_tier?: Database["public"]["Enums"]["comm_tier"]
          created_at?: string
          created_version?: number
          id?: string
          kind?: string
          message_id?: string | null
          model_tier?: Database["public"]["Enums"]["comm_tier"] | null
          pruned_at?: string | null
          pruned_version?: number | null
          purged_at?: string | null
          sender_handle?: string
          sender_name?: string | null
          subject?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comm_corrections_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "comm_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_corrections_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "v_reader_worklist"
            referencedColumns: ["comm_message_id"]
          },
        ]
      }
      comm_handles: {
        Row: {
          created_at: string
          handle: string
          id: string
          kind: string
          person_id: string
        }
        Insert: {
          created_at?: string
          handle: string
          id?: string
          kind: string
          person_id: string
        }
        Update: {
          created_at?: string
          handle?: string
          id?: string
          kind?: string
          person_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comm_handles_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "comm_people"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_messages: {
        Row: {
          account_id: string
          ask: string | null
          body: string
          body_extracted: boolean
          chat_name: string | null
          classified_at: string | null
          classify_attempts: number
          cleared_at: string | null
          cleared_by: string | null
          created_at: string
          direction: string
          filtered_reason: string | null
          has_attachments: boolean
          has_list_header: boolean
          id: string
          in_reply_to: string | null
          inbox_item_id: string | null
          judged_by: string | null
          participants: string[]
          reader_claimed_at: string | null
          received_at: string
          reclassify_failed_at: string | null
          reclassify_requested_at: string | null
          references_ids: string[]
          rfc822_message_id: string | null
          sender_handle: string
          sender_name: string | null
          source_id: string
          subject: string | null
          thread_key: string
          tier: Database["public"]["Enums"]["comm_tier"] | null
          verdict_id: string | null
        }
        Insert: {
          account_id: string
          ask?: string | null
          body?: string
          body_extracted?: boolean
          chat_name?: string | null
          classified_at?: string | null
          classify_attempts?: number
          cleared_at?: string | null
          cleared_by?: string | null
          created_at?: string
          direction?: string
          filtered_reason?: string | null
          has_attachments?: boolean
          has_list_header?: boolean
          id?: string
          in_reply_to?: string | null
          inbox_item_id?: string | null
          judged_by?: string | null
          participants?: string[]
          reader_claimed_at?: string | null
          received_at: string
          reclassify_failed_at?: string | null
          reclassify_requested_at?: string | null
          references_ids?: string[]
          rfc822_message_id?: string | null
          sender_handle: string
          sender_name?: string | null
          source_id: string
          subject?: string | null
          thread_key: string
          tier?: Database["public"]["Enums"]["comm_tier"] | null
          verdict_id?: string | null
        }
        Update: {
          account_id?: string
          ask?: string | null
          body?: string
          body_extracted?: boolean
          chat_name?: string | null
          classified_at?: string | null
          classify_attempts?: number
          cleared_at?: string | null
          cleared_by?: string | null
          created_at?: string
          direction?: string
          filtered_reason?: string | null
          has_attachments?: boolean
          has_list_header?: boolean
          id?: string
          in_reply_to?: string | null
          inbox_item_id?: string | null
          judged_by?: string | null
          participants?: string[]
          reader_claimed_at?: string | null
          received_at?: string
          reclassify_failed_at?: string | null
          reclassify_requested_at?: string | null
          references_ids?: string[]
          rfc822_message_id?: string | null
          sender_handle?: string
          sender_name?: string | null
          source_id?: string
          subject?: string | null
          thread_key?: string
          tier?: Database["public"]["Enums"]["comm_tier"] | null
          verdict_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comm_messages_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "comm_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_messages_inbox_item_id_fkey"
            columns: ["inbox_item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_messages_inbox_item_id_fkey"
            columns: ["inbox_item_id"]
            isOneToOne: false
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_messages_verdict_fk"
            columns: ["verdict_id"]
            isOneToOne: false
            referencedRelation: "comm_verdicts"
            referencedColumns: ["id"]
          },
        ]
      }
      comm_people: {
        Row: {
          created_at: string
          id: string
          name: string
          notes: string | null
          priority: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          priority?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          priority?: string
        }
        Relationships: []
      }
      comm_rubrics: {
        Row: {
          body: string
          created_at: string
          id: string
          version: number
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          version: number
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          version?: number
        }
        Relationships: []
      }
      comm_verdicts: {
        Row: {
          ask: string
          created_at: string
          example_set_version: number
          id: string
          message_id: string
          model: string
          owes_reply: boolean
          person_id: string | null
          prompt_version: number
          provider: string
          reason: string
          rubric_version: number
          tier: Database["public"]["Enums"]["comm_tier"]
        }
        Insert: {
          ask: string
          created_at?: string
          example_set_version: number
          id?: string
          message_id: string
          model: string
          owes_reply: boolean
          person_id?: string | null
          prompt_version: number
          provider: string
          reason: string
          rubric_version: number
          tier: Database["public"]["Enums"]["comm_tier"]
        }
        Update: {
          ask?: string
          created_at?: string
          example_set_version?: number
          id?: string
          message_id?: string
          model?: string
          owes_reply?: boolean
          person_id?: string | null
          prompt_version?: number
          provider?: string
          reason?: string
          rubric_version?: number
          tier?: Database["public"]["Enums"]["comm_tier"]
        }
        Relationships: [
          {
            foreignKeyName: "comm_verdicts_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "comm_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comm_verdicts_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "v_reader_worklist"
            referencedColumns: ["comm_message_id"]
          },
          {
            foreignKeyName: "comm_verdicts_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "comm_people"
            referencedColumns: ["id"]
          },
        ]
      }
      digest_pause: {
        Row: {
          id: boolean
          paused_at: string
          resume_on: string | null
        }
        Insert: {
          id?: boolean
          paused_at?: string
          resume_on?: string | null
        }
        Update: {
          id?: boolean
          paused_at?: string
          resume_on?: string | null
        }
        Relationships: []
      }
      epics: {
        Row: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          notes: string | null
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url?: string | null
          spec_markdown?: string | null
          spec_path?: string | null
          spec_sha?: string | null
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          project_id?: string
          ref?: string
          ref_number?: number
          refinement_pr_url?: string | null
          spec_markdown?: string | null
          spec_path?: string | null
          spec_sha?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "epics_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      folders: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      habit_entries: {
        Row: {
          created_at: string
          entry_date: string
          habit_id: string
          id: string
          note: string | null
          results: Json | null
          status: Database["public"]["Enums"]["habit_day_status"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          entry_date: string
          habit_id: string
          id?: string
          note?: string | null
          results?: Json | null
          status: Database["public"]["Enums"]["habit_day_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          entry_date?: string
          habit_id?: string
          id?: string
          note?: string | null
          results?: Json | null
          status?: Database["public"]["Enums"]["habit_day_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "habit_entries_habit_id_fkey"
            columns: ["habit_id"]
            isOneToOne: false
            referencedRelation: "habits"
            referencedColumns: ["id"]
          },
        ]
      }
      habits: {
        Row: {
          active_days: number[]
          allowance: number
          archived_at: string | null
          created_at: string
          criteria: Json
          id: string
          name: string
          notes: string | null
          sort_order: number | null
          started_on: string
        }
        Insert: {
          active_days?: number[]
          allowance?: number
          archived_at?: string | null
          created_at?: string
          criteria: Json
          id?: string
          name: string
          notes?: string | null
          sort_order?: number | null
          started_on?: string
        }
        Update: {
          active_days?: number[]
          allowance?: number
          archived_at?: string | null
          created_at?: string
          criteria?: Json
          id?: string
          name?: string
          notes?: string | null
          sort_order?: number | null
          started_on?: string
        }
        Relationships: []
      }
      instapaper_todos: {
        Row: {
          bookmark_id: number
          captured_at: string
          highlight_id: number
          item_id: string | null
        }
        Insert: {
          bookmark_id: number
          captured_at?: string
          highlight_id: number
          item_id?: string | null
        }
        Update: {
          bookmark_id?: number
          captured_at?: string
          highlight_id?: number
          item_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instapaper_todos_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instapaper_todos_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
        ]
      }
      items: {
        Row: {
          classified_at: string | null
          classified_guess: Json | null
          classified_model: string | null
          classified_prompt_version: number | null
          classified_provider: string | null
          classify_attempts: number
          completed_at: string | null
          created_at: string
          created_by_agent: boolean
          dispatched_at: string | null
          due_date: string | null
          due_time: string | null
          folder_id: string | null
          id: string
          intended_epic_id: string | null
          intended_project_id: string | null
          item_type: Database["public"]["Enums"]["item_type"]
          notes: string | null
          occurrence_index: number | null
          parent_id: string | null
          priority: Database["public"]["Enums"]["task_priority"] | null
          raw_capture: string | null
          recurrence: Json | null
          recurrence_series_id: string | null
          sort_order: number
          source_session_id: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["item_status"]
          title: string
          weekly_plan_id: string | null
        }
        Insert: {
          classified_at?: string | null
          classified_guess?: Json | null
          classified_model?: string | null
          classified_prompt_version?: number | null
          classified_provider?: string | null
          classify_attempts?: number
          completed_at?: string | null
          created_at?: string
          created_by_agent?: boolean
          dispatched_at?: string | null
          due_date?: string | null
          due_time?: string | null
          folder_id?: string | null
          id?: string
          intended_epic_id?: string | null
          intended_project_id?: string | null
          item_type?: Database["public"]["Enums"]["item_type"]
          notes?: string | null
          occurrence_index?: number | null
          parent_id?: string | null
          priority?: Database["public"]["Enums"]["task_priority"] | null
          raw_capture?: string | null
          recurrence?: Json | null
          recurrence_series_id?: string | null
          sort_order?: number
          source_session_id?: string | null
          source_url?: string | null
          status?: Database["public"]["Enums"]["item_status"]
          title: string
          weekly_plan_id?: string | null
        }
        Update: {
          classified_at?: string | null
          classified_guess?: Json | null
          classified_model?: string | null
          classified_prompt_version?: number | null
          classified_provider?: string | null
          classify_attempts?: number
          completed_at?: string | null
          created_at?: string
          created_by_agent?: boolean
          dispatched_at?: string | null
          due_date?: string | null
          due_time?: string | null
          folder_id?: string | null
          id?: string
          intended_epic_id?: string | null
          intended_project_id?: string | null
          item_type?: Database["public"]["Enums"]["item_type"]
          notes?: string | null
          occurrence_index?: number | null
          parent_id?: string | null
          priority?: Database["public"]["Enums"]["task_priority"] | null
          raw_capture?: string | null
          recurrence?: Json | null
          recurrence_series_id?: string | null
          sort_order?: number
          source_session_id?: string | null
          source_url?: string | null
          status?: Database["public"]["Enums"]["item_status"]
          title?: string
          weekly_plan_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "items_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_intended_epic_id_fkey"
            columns: ["intended_epic_id"]
            isOneToOne: false
            referencedRelation: "epics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_intended_project_id_fkey"
            columns: ["intended_project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_weekly_plan_id_fkey"
            columns: ["weekly_plan_id"]
            isOneToOne: false
            referencedRelation: "weekly_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      model_price_history: {
        Row: {
          effective_from: string
          fetched: string[]
          fetched_at: string
          rates: Json
          source: string
        }
        Insert: {
          effective_from: string
          fetched?: string[]
          fetched_at: string
          rates: Json
          source: string
        }
        Update: {
          effective_from?: string
          fetched?: string[]
          fetched_at?: string
          rates?: Json
          source?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          abandoned_at: string | null
          attempts: number
          claimed_at: string
          comm_message_id: string | null
          fire_key: string
          id: string
          item_id: string | null
          kind: string
          last_error: string | null
          leased_at: string | null
          sent_at: string | null
          telegram_message_id: number | null
          text: string | null
        }
        Insert: {
          abandoned_at?: string | null
          attempts?: number
          claimed_at?: string
          comm_message_id?: string | null
          fire_key: string
          id?: string
          item_id?: string | null
          kind: string
          last_error?: string | null
          leased_at?: string | null
          sent_at?: string | null
          telegram_message_id?: number | null
          text?: string | null
        }
        Update: {
          abandoned_at?: string | null
          attempts?: number
          claimed_at?: string
          comm_message_id?: string | null
          fire_key?: string
          id?: string
          item_id?: string | null
          kind?: string
          last_error?: string | null
          leased_at?: string | null
          sent_at?: string | null
          telegram_message_id?: number | null
          text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_comm_message_id_fkey"
            columns: ["comm_message_id"]
            isOneToOne: false
            referencedRelation: "comm_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_comm_message_id_fkey"
            columns: ["comm_message_id"]
            isOneToOne: false
            referencedRelation: "v_reader_worklist"
            referencedColumns: ["comm_message_id"]
          },
          {
            foreignKeyName: "notifications_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
        ]
      }
      project_docs: {
        Row: {
          action_items: Json
          attempts: number
          body: string | null
          created_at: string
          gist: string | null
          id: string
          item_id: string | null
          kind: string
          landed_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          needs_fetch: boolean
          path: string
          pr_updated_at: string | null
          pr_url: string | null
          project_id: string
          prompt_version: number | null
          read_at: string | null
          seen_at: string | null
          sent_action_items: string[]
          session_id: string | null
          sha: string | null
          state: string
          summarized_at: string | null
          summarizing_since: string | null
          summary_state: string
          title: string | null
          updated_since_seen: boolean
        }
        Insert: {
          action_items?: Json
          attempts?: number
          body?: string | null
          created_at?: string
          gist?: string | null
          id?: string
          item_id?: string | null
          kind: string
          landed_at?: string | null
          last_error?: string | null
          model?: string | null
          model_called_at?: string | null
          needs_fetch?: boolean
          path: string
          pr_updated_at?: string | null
          pr_url?: string | null
          project_id: string
          prompt_version?: number | null
          read_at?: string | null
          seen_at?: string | null
          sent_action_items?: string[]
          session_id?: string | null
          sha?: string | null
          state?: string
          summarized_at?: string | null
          summarizing_since?: string | null
          summary_state: string
          title?: string | null
          updated_since_seen?: boolean
        }
        Update: {
          action_items?: Json
          attempts?: number
          body?: string | null
          created_at?: string
          gist?: string | null
          id?: string
          item_id?: string | null
          kind?: string
          landed_at?: string | null
          last_error?: string | null
          model?: string | null
          model_called_at?: string | null
          needs_fetch?: boolean
          path?: string
          pr_updated_at?: string | null
          pr_url?: string | null
          project_id?: string
          prompt_version?: number | null
          read_at?: string | null
          seen_at?: string | null
          sent_action_items?: string[]
          session_id?: string | null
          sha?: string | null
          state?: string
          summarized_at?: string | null
          summarizing_since?: string | null
          summary_state?: string
          title?: string | null
          updated_since_seen?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "project_docs_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "code_items"
            referencedColumns: ["item_id"]
          },
          {
            foreignKeyName: "project_docs_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "v_code_stories"
            referencedColumns: ["item_id"]
          },
          {
            foreignKeyName: "project_docs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          cloud_environment: string | null
          color: string | null
          created_at: string
          description: string | null
          exclude_from_pr_ratio: boolean
          github_url: string | null
          id: string
          key: string
          name: string
          ref_seq: number
          repo_name: string
          repo_owner: string
        }
        Insert: {
          cloud_environment?: string | null
          color?: string | null
          created_at?: string
          description?: string | null
          exclude_from_pr_ratio?: boolean
          github_url?: string | null
          id?: string
          key: string
          name: string
          ref_seq?: number
          repo_name: string
          repo_owner: string
        }
        Update: {
          cloud_environment?: string | null
          color?: string | null
          created_at?: string
          description?: string | null
          exclude_from_pr_ratio?: boolean
          github_url?: string | null
          id?: string
          key?: string
          name?: string
          ref_seq?: number
          repo_name?: string
          repo_owner?: string
        }
        Relationships: []
      }
      reader_health: {
        Row: {
          calls_day: string | null
          calls_today: number | null
          daily_cap: number | null
          id: number
          instapaper_last_error: string | null
          instapaper_last_error_at: string | null
          instapaper_last_success_at: string | null
          last_error: string | null
          last_error_at: string | null
          last_run_at: string | null
          last_success_at: string | null
          to_inbox_last_error: string | null
          to_inbox_last_error_at: string | null
          to_inbox_last_success_at: string | null
        }
        Insert: {
          calls_day?: string | null
          calls_today?: number | null
          daily_cap?: number | null
          id?: number
          instapaper_last_error?: string | null
          instapaper_last_error_at?: string | null
          instapaper_last_success_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_run_at?: string | null
          last_success_at?: string | null
          to_inbox_last_error?: string | null
          to_inbox_last_error_at?: string | null
          to_inbox_last_success_at?: string | null
        }
        Update: {
          calls_day?: string | null
          calls_today?: number | null
          daily_cap?: number | null
          id?: number
          instapaper_last_error?: string | null
          instapaper_last_error_at?: string | null
          instapaper_last_success_at?: string | null
          last_error?: string | null
          last_error_at?: string | null
          last_run_at?: string | null
          last_success_at?: string | null
          to_inbox_last_error?: string | null
          to_inbox_last_error_at?: string | null
          to_inbox_last_success_at?: string | null
        }
        Relationships: []
      }
      reader_posts: {
        Row: {
          account_key: string | null
          archived_at: string | null
          author: string | null
          canonical_url: string | null
          comm_message_id: string | null
          created_at: string
          feed_entry_id: string | null
          further_sent_instapaper: string[]
          further_sent_reader: string[]
          gist: string | null
          gmail_message_id: string | null
          headline: string | null
          html: string | null
          html_extracted: boolean
          id: string
          instapaper_bookmark_id: number | null
          instapaper_sent_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          opened_at: string | null
          overview: Json | null
          prompt_version: number | null
          publication_id: string | null
          received_at: string
          research_attempts: number
          research_brief: string | null
          research_delivered_at: string | null
          research_error: string | null
          research_fired_at: string | null
          research_session_url: string | null
          research_state: string | null
          rfc822_message_id: string | null
          site: string | null
          source: string
          summarize_attempts: number
          summarized_at: string | null
          summarizing_since: string | null
          summary_kind: string | null
          summary_kind_pick: string | null
          summary_state: string
          text: string | null
          text_swept_at: string | null
          title: string
          wiki_sent_evidence: string[]
          wiki_sent_ideas: string[]
          word_count: number
        }
        Insert: {
          account_key?: string | null
          archived_at?: string | null
          author?: string | null
          canonical_url?: string | null
          comm_message_id?: string | null
          created_at?: string
          feed_entry_id?: string | null
          further_sent_instapaper?: string[]
          further_sent_reader?: string[]
          gist?: string | null
          gmail_message_id?: string | null
          headline?: string | null
          html?: string | null
          html_extracted?: boolean
          id?: string
          instapaper_bookmark_id?: number | null
          instapaper_sent_at?: string | null
          last_error?: string | null
          model?: string | null
          model_called_at?: string | null
          opened_at?: string | null
          overview?: Json | null
          prompt_version?: number | null
          publication_id?: string | null
          received_at: string
          research_attempts?: number
          research_brief?: string | null
          research_delivered_at?: string | null
          research_error?: string | null
          research_fired_at?: string | null
          research_session_url?: string | null
          research_state?: string | null
          rfc822_message_id?: string | null
          site?: string | null
          source?: string
          summarize_attempts?: number
          summarized_at?: string | null
          summarizing_since?: string | null
          summary_kind?: string | null
          summary_kind_pick?: string | null
          summary_state?: string
          text?: string | null
          text_swept_at?: string | null
          title: string
          wiki_sent_evidence?: string[]
          wiki_sent_ideas?: string[]
          word_count?: number
        }
        Update: {
          account_key?: string | null
          archived_at?: string | null
          author?: string | null
          canonical_url?: string | null
          comm_message_id?: string | null
          created_at?: string
          feed_entry_id?: string | null
          further_sent_instapaper?: string[]
          further_sent_reader?: string[]
          gist?: string | null
          gmail_message_id?: string | null
          headline?: string | null
          html?: string | null
          html_extracted?: boolean
          id?: string
          instapaper_bookmark_id?: number | null
          instapaper_sent_at?: string | null
          last_error?: string | null
          model?: string | null
          model_called_at?: string | null
          opened_at?: string | null
          overview?: Json | null
          prompt_version?: number | null
          publication_id?: string | null
          received_at?: string
          research_attempts?: number
          research_brief?: string | null
          research_delivered_at?: string | null
          research_error?: string | null
          research_fired_at?: string | null
          research_session_url?: string | null
          research_state?: string | null
          rfc822_message_id?: string | null
          site?: string | null
          source?: string
          summarize_attempts?: number
          summarized_at?: string | null
          summarizing_since?: string | null
          summary_kind?: string | null
          summary_kind_pick?: string | null
          summary_state?: string
          text?: string | null
          text_swept_at?: string | null
          title?: string
          wiki_sent_evidence?: string[]
          wiki_sent_ideas?: string[]
          word_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "reader_posts_comm_message_id_fkey"
            columns: ["comm_message_id"]
            isOneToOne: false
            referencedRelation: "comm_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reader_posts_comm_message_id_fkey"
            columns: ["comm_message_id"]
            isOneToOne: false
            referencedRelation: "v_reader_worklist"
            referencedColumns: ["comm_message_id"]
          },
          {
            foreignKeyName: "reader_posts_publication_id_fkey"
            columns: ["publication_id"]
            isOneToOne: false
            referencedRelation: "reader_publications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reader_posts_publication_id_fkey"
            columns: ["publication_id"]
            isOneToOne: false
            referencedRelation: "v_reader_publications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reader_posts_publication_id_fkey"
            columns: ["publication_id"]
            isOneToOne: false
            referencedRelation: "v_reader_worklist"
            referencedColumns: ["publication_id"]
          },
        ]
      }
      reader_publications: {
        Row: {
          created_at: string
          domain: string | null
          enabled: boolean
          feed_checked_at: string | null
          feed_etag: string | null
          feed_last_error: string | null
          feed_last_error_at: string | null
          feed_last_modified: string | null
          feed_last_success_at: string | null
          feed_url: string | null
          first_seen_at: string
          handle: string | null
          id: string
          name: string
          notes: string | null
          source: string
          summary_kind: string | null
        }
        Insert: {
          created_at?: string
          domain?: string | null
          enabled?: boolean
          feed_checked_at?: string | null
          feed_etag?: string | null
          feed_last_error?: string | null
          feed_last_error_at?: string | null
          feed_last_modified?: string | null
          feed_last_success_at?: string | null
          feed_url?: string | null
          first_seen_at?: string
          handle?: string | null
          id?: string
          name: string
          notes?: string | null
          source: string
          summary_kind?: string | null
        }
        Update: {
          created_at?: string
          domain?: string | null
          enabled?: boolean
          feed_checked_at?: string | null
          feed_etag?: string | null
          feed_last_error?: string | null
          feed_last_error_at?: string | null
          feed_last_modified?: string | null
          feed_last_success_at?: string | null
          feed_url?: string | null
          first_seen_at?: string
          handle?: string | null
          id?: string
          name?: string
          notes?: string | null
          source?: string
          summary_kind?: string | null
        }
        Relationships: []
      }
      weekly_plans: {
        Row: {
          html: string
          id: string
          uploaded_at: string
        }
        Insert: {
          html: string
          id?: string
          uploaded_at?: string
        }
        Update: {
          html?: string
          id?: string
          uploaded_at?: string
        }
        Relationships: []
      }
      wiki_pages: {
        Row: {
          blob_oid: string
          body: string
          commit_oid: string
          created: string | null
          links: string[]
          parse_error: string | null
          path: string
          search: unknown
          section: string
          sources: string[]
          summary: string
          synced_at: string
          tags: string[]
          title: string
          updated: string | null
        }
        Insert: {
          blob_oid: string
          body?: string
          commit_oid: string
          created?: string | null
          links?: string[]
          parse_error?: string | null
          path: string
          search?: unknown
          section: string
          sources?: string[]
          summary?: string
          synced_at?: string
          tags?: string[]
          title: string
          updated?: string | null
        }
        Update: {
          blob_oid?: string
          body?: string
          commit_oid?: string
          created?: string | null
          links?: string[]
          parse_error?: string | null
          path?: string
          search?: unknown
          section?: string
          sources?: string[]
          summary?: string
          synced_at?: string
          tags?: string[]
          title?: string
          updated?: string | null
        }
        Relationships: []
      }
      wiki_sync: {
        Row: {
          commit_oid: string | null
          id: number
          last_error: string | null
          last_error_at: string | null
          pending: number
          synced_at: string | null
        }
        Insert: {
          commit_oid?: string | null
          id?: number
          last_error?: string | null
          last_error_at?: string | null
          pending?: number
          synced_at?: string | null
        }
        Update: {
          commit_oid?: string | null
          id?: number
          last_error?: string | null
          last_error_at?: string | null
          pending?: number
          synced_at?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      task_items: {
        Row: {
          classified_at: string | null
          classified_guess: Json | null
          classified_model: string | null
          classified_prompt_version: number | null
          classified_provider: string | null
          classify_attempts: number | null
          completed_at: string | null
          created_at: string | null
          created_by_agent: boolean | null
          dispatched_at: string | null
          due_date: string | null
          due_time: string | null
          folder_id: string | null
          id: string | null
          intended_epic_id: string | null
          intended_project_id: string | null
          item_type: Database["public"]["Enums"]["item_type"] | null
          notes: string | null
          occurrence_index: number | null
          parent_id: string | null
          priority: Database["public"]["Enums"]["task_priority"] | null
          raw_capture: string | null
          recurrence: Json | null
          recurrence_series_id: string | null
          sort_order: number | null
          source_session_id: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["item_status"] | null
          title: string | null
          weekly_plan_id: string | null
        }
        Insert: {
          classified_at?: string | null
          classified_guess?: Json | null
          classified_model?: string | null
          classified_prompt_version?: number | null
          classified_provider?: string | null
          classify_attempts?: number | null
          completed_at?: string | null
          created_at?: string | null
          created_by_agent?: boolean | null
          dispatched_at?: string | null
          due_date?: string | null
          due_time?: string | null
          folder_id?: string | null
          id?: string | null
          intended_epic_id?: string | null
          intended_project_id?: string | null
          item_type?: Database["public"]["Enums"]["item_type"] | null
          notes?: string | null
          occurrence_index?: number | null
          parent_id?: string | null
          priority?: Database["public"]["Enums"]["task_priority"] | null
          raw_capture?: string | null
          recurrence?: Json | null
          recurrence_series_id?: string | null
          sort_order?: number | null
          source_session_id?: string | null
          source_url?: string | null
          status?: Database["public"]["Enums"]["item_status"] | null
          title?: string | null
          weekly_plan_id?: string | null
        }
        Update: {
          classified_at?: string | null
          classified_guess?: Json | null
          classified_model?: string | null
          classified_prompt_version?: number | null
          classified_provider?: string | null
          classify_attempts?: number | null
          completed_at?: string | null
          created_at?: string | null
          created_by_agent?: boolean | null
          dispatched_at?: string | null
          due_date?: string | null
          due_time?: string | null
          folder_id?: string | null
          id?: string | null
          intended_epic_id?: string | null
          intended_project_id?: string | null
          item_type?: Database["public"]["Enums"]["item_type"] | null
          notes?: string | null
          occurrence_index?: number | null
          parent_id?: string | null
          priority?: Database["public"]["Enums"]["task_priority"] | null
          raw_capture?: string | null
          recurrence?: Json | null
          recurrence_series_id?: string | null
          sort_order?: number | null
          source_session_id?: string | null
          source_url?: string | null
          status?: Database["public"]["Enums"]["item_status"] | null
          title?: string | null
          weekly_plan_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "items_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_intended_epic_id_fkey"
            columns: ["intended_epic_id"]
            isOneToOne: false
            referencedRelation: "epics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_intended_project_id_fkey"
            columns: ["intended_project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "items_weekly_plan_id_fkey"
            columns: ["weekly_plan_id"]
            isOneToOne: false
            referencedRelation: "weekly_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      v_code_stories: {
        Row: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          code_created_at: string | null
          code_updated_at: string | null
          created_by_agent: boolean | null
          epic_archived_at: string | null
          epic_id: string | null
          epic_name: string | null
          epic_ref: string | null
          epic_spec_path: string | null
          factory_state:
            | Database["public"]["Enums"]["code_factory_state"]
            | null
          implementation_pr_url: string | null
          item_created_at: string | null
          item_id: string | null
          lane: Database["public"]["Enums"]["code_lane"] | null
          notes: string | null
          priority: number | null
          project_id: string | null
          project_key: string | null
          project_name: string | null
          ref: string | null
          ref_number: number | null
          refinement_pr_url: string | null
          repo_name: string | null
          repo_owner: string | null
          requires_refinement: boolean | null
          source_session_id: string | null
          source_url: string | null
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          title: string | null
        }
        Relationships: [
          {
            foreignKeyName: "code_items_epic_id_fkey"
            columns: ["epic_id"]
            isOneToOne: false
            referencedRelation: "epics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "code_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "code_items_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: true
            referencedRelation: "task_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "code_items_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      v_reader_candidates: {
        Row: {
          handle: string | null
          last_seen_at: string | null
          message_count: number | null
          name: string | null
        }
        Relationships: []
      }
      v_reader_discovery: {
        Row: {
          first_seen_at: string | null
          handle: string | null
          message_count: number | null
          name: string | null
        }
        Relationships: []
      }
      v_reader_publications: {
        Row: {
          created_at: string | null
          domain: string | null
          enabled: boolean | null
          feed_checked_at: string | null
          feed_etag: string | null
          feed_last_error: string | null
          feed_last_error_at: string | null
          feed_last_modified: string | null
          feed_last_success_at: string | null
          feed_url: string | null
          first_seen_at: string | null
          handle: string | null
          id: string | null
          last_post_at: string | null
          name: string | null
          notes: string | null
          source: string | null
          summary_kind: string | null
        }
        Relationships: []
      }
      v_reader_worklist: {
        Row: {
          account_key: string | null
          comm_message_id: string | null
          gmail_message_id: string | null
          publication_id: string | null
          received_at: string | null
          rfc822_message_id: string | null
          sender_handle: string | null
          sender_name: string | null
          subject: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      append_further_reading_sent: {
        Args: { p_destination: string; p_post: string; p_urls: string[] }
        Returns: {
          account_key: string | null
          archived_at: string | null
          author: string | null
          canonical_url: string | null
          comm_message_id: string | null
          created_at: string
          feed_entry_id: string | null
          further_sent_instapaper: string[]
          further_sent_reader: string[]
          gist: string | null
          gmail_message_id: string | null
          headline: string | null
          html: string | null
          html_extracted: boolean
          id: string
          instapaper_bookmark_id: number | null
          instapaper_sent_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          opened_at: string | null
          overview: Json | null
          prompt_version: number | null
          publication_id: string | null
          received_at: string
          research_attempts: number
          research_brief: string | null
          research_delivered_at: string | null
          research_error: string | null
          research_fired_at: string | null
          research_session_url: string | null
          research_state: string | null
          rfc822_message_id: string | null
          site: string | null
          source: string
          summarize_attempts: number
          summarized_at: string | null
          summarizing_since: string | null
          summary_kind: string | null
          summary_kind_pick: string | null
          summary_state: string
          text: string | null
          text_swept_at: string | null
          title: string
          wiki_sent_evidence: string[]
          wiki_sent_ideas: string[]
          word_count: number
        }[]
        SetofOptions: {
          from: "*"
          to: "reader_posts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      append_model_prices: {
        Args: { p_rates: Json; p_source: string }
        Returns: {
          appended: boolean
          changed: string[]
          repriced: number
        }[]
      }
      append_wiki_sent_ideas: {
        Args: { p_ideas: string[]; p_post: string }
        Returns: {
          account_key: string | null
          archived_at: string | null
          author: string | null
          canonical_url: string | null
          comm_message_id: string | null
          created_at: string
          feed_entry_id: string | null
          further_sent_instapaper: string[]
          further_sent_reader: string[]
          gist: string | null
          gmail_message_id: string | null
          headline: string | null
          html: string | null
          html_extracted: boolean
          id: string
          instapaper_bookmark_id: number | null
          instapaper_sent_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          opened_at: string | null
          overview: Json | null
          prompt_version: number | null
          publication_id: string | null
          received_at: string
          research_attempts: number
          research_brief: string | null
          research_delivered_at: string | null
          research_error: string | null
          research_fired_at: string | null
          research_session_url: string | null
          research_state: string | null
          rfc822_message_id: string | null
          site: string | null
          source: string
          summarize_attempts: number
          summarized_at: string | null
          summarizing_since: string | null
          summary_kind: string | null
          summary_kind_pick: string | null
          summary_state: string
          text: string | null
          text_swept_at: string | null
          title: string
          wiki_sent_evidence: string[]
          wiki_sent_ideas: string[]
          word_count: number
        }[]
        SetofOptions: {
          from: "*"
          to: "reader_posts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      append_wiki_sent_picks: {
        Args: { p_evidence: string[]; p_ideas: string[]; p_post: string }
        Returns: {
          account_key: string | null
          archived_at: string | null
          author: string | null
          canonical_url: string | null
          comm_message_id: string | null
          created_at: string
          feed_entry_id: string | null
          further_sent_instapaper: string[]
          further_sent_reader: string[]
          gist: string | null
          gmail_message_id: string | null
          headline: string | null
          html: string | null
          html_extracted: boolean
          id: string
          instapaper_bookmark_id: number | null
          instapaper_sent_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          opened_at: string | null
          overview: Json | null
          prompt_version: number | null
          publication_id: string | null
          received_at: string
          research_attempts: number
          research_brief: string | null
          research_delivered_at: string | null
          research_error: string | null
          research_fired_at: string | null
          research_session_url: string | null
          research_state: string | null
          rfc822_message_id: string | null
          site: string | null
          source: string
          summarize_attempts: number
          summarized_at: string | null
          summarizing_since: string | null
          summary_kind: string | null
          summary_kind_pick: string | null
          summary_state: string
          text: string | null
          text_swept_at: string | null
          title: string
          wiki_sent_evidence: string[]
          wiki_sent_ideas: string[]
          word_count: number
        }[]
        SetofOptions: {
          from: "*"
          to: "reader_posts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      capture_instapaper_todos: {
        Args: { p_bookmark_id: number; p_todos: Json }
        Returns: number
      }
      claim_notifications: {
        Args: {
          p_asap_overdue?: boolean
          p_digest_time?: string
          p_limit: number
          p_now: string
          p_today_alert_time?: string
          p_zone: string
        }
        Returns: {
          account: string
          ask: string
          attempts: number
          due_time: string
          id: string
          kind: string
          sender: string
          title: string
        }[]
      }
      code_session_cost: {
        Args: { p_at: string; p_usage: Json }
        Returns: number
      }
      code_session_hook_warnings: { Args: never; Returns: string[] }
      code_session_priced_warnings: {
        Args: { p_unknown: boolean; p_warnings: string[] }
        Returns: string[]
      }
      code_session_recorded_cost: {
        Args: { p_at: string; p_usage: Json; p_warnings: string[] }
        Returns: number
      }
      code_session_stop_warnings: { Args: never; Returns: string[] }
      comm_canonical_handle: { Args: { p_handle: string }; Returns: string }
      comm_canonicalise_handles: { Args: never; Returns: number }
      comm_create_inbox_item: {
        Args: {
          p_also_clear?: string[]
          p_message: string
          p_notes: string
          p_source_url?: string
          p_title: string
        }
        Returns: Json
      }
      comm_example_set_version: { Args: never; Returns: number }
      comm_purge: {
        Args: { p_account?: string; p_before?: string; p_message?: string }
        Returns: number
      }
      comm_record_reply: {
        Args: {
          p_account: string
          p_at: string
          p_references: string[]
          p_thread_key: string
        }
        Returns: number
      }
      comm_sweep_expired: { Args: { p_days?: number }; Returns: number }
      comm_thread_context: {
        Args: { p_limit?: number; p_max_age?: string; p_message_ids: string[] }
        Returns: {
          body: string
          body_extracted: boolean
          direction: string
          for_message_id: string
          has_attachments: boolean
          received_at: string
          sender_handle: string
          sender_name: string
        }[]
      }
      complete_and_spawn: {
        Args: { next_due: string; next_index: number; root_id: string }
        Returns: Json
      }
      complete_subtree: {
        Args: { root_id: string }
        Returns: {
          classified_at: string | null
          classified_guess: Json | null
          classified_model: string | null
          classified_prompt_version: number | null
          classified_provider: string | null
          classify_attempts: number
          completed_at: string | null
          created_at: string
          created_by_agent: boolean
          dispatched_at: string | null
          due_date: string | null
          due_time: string | null
          folder_id: string | null
          id: string
          intended_epic_id: string | null
          intended_project_id: string | null
          item_type: Database["public"]["Enums"]["item_type"]
          notes: string | null
          occurrence_index: number | null
          parent_id: string | null
          priority: Database["public"]["Enums"]["task_priority"] | null
          raw_capture: string | null
          recurrence: Json | null
          recurrence_series_id: string | null
          sort_order: number
          source_session_id: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["item_status"]
          title: string
          weekly_plan_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      consume_article_items: { Args: { p_ids: string[] }; Returns: number }
      convert_to_code_epic: {
        Args: { p_item: string; p_project: string }
        Returns: Json
      }
      create_code_story: {
        Args: {
          p_epic: string
          p_notes?: string
          p_project: string
          p_requires_refinement?: boolean
          p_title: string
        }
        Returns: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          created_at: string
          done_at: string | null
          epic_id: string
          factory_state: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url: string | null
          item_id: string
          lane: Database["public"]["Enums"]["code_lane"]
          priority: number
          priority_rev: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          requires_refinement: boolean
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "code_items"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_epic: {
        Args: { p_name: string; p_project: string }
        Returns: {
          archived_at: string | null
          created_at: string
          id: string
          name: string
          notes: string | null
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
        }
        SetofOptions: {
          from: "*"
          to: "epics"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_weekly_plan_items: {
        Args: { p_items: Json; p_plan: string }
        Returns: {
          classified_at: string | null
          classified_guess: Json | null
          classified_model: string | null
          classified_prompt_version: number | null
          classified_provider: string | null
          classify_attempts: number
          completed_at: string | null
          created_at: string
          created_by_agent: boolean
          dispatched_at: string | null
          due_date: string | null
          due_time: string | null
          folder_id: string | null
          id: string
          intended_epic_id: string | null
          intended_project_id: string | null
          item_type: Database["public"]["Enums"]["item_type"]
          notes: string | null
          occurrence_index: number | null
          parent_id: string | null
          priority: Database["public"]["Enums"]["task_priority"] | null
          raw_capture: string | null
          recurrence: Json | null
          recurrence_series_id: string | null
          sort_order: number
          source_session_id: string | null
          source_url: string | null
          status: Database["public"]["Enums"]["item_status"]
          title: string
          weekly_plan_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      digest_facts: { Args: { p_now: string; p_zone: string }; Returns: Json }
      enter_code_module: {
        Args: {
          p_epic: string
          p_item: string
          p_project: string
          p_requires_refinement?: boolean
        }
        Returns: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          created_at: string
          done_at: string | null
          epic_id: string
          factory_state: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url: string | null
          item_id: string
          lane: Database["public"]["Enums"]["code_lane"]
          priority: number
          priority_rev: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          requires_refinement: boolean
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "code_items"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_subtree: {
        Args: { root_id: string }
        Returns: {
          completed_at: string
          created_at: string
          depth: number
          due_date: string
          folder_id: string
          id: string
          item_type: Database["public"]["Enums"]["item_type"]
          notes: string
          occurrence_index: number
          parent_id: string
          raw_capture: string
          recurrence: Json
          recurrence_series_id: string
          source_url: string
          status: Database["public"]["Enums"]["item_status"]
          title: string
        }[]
      }
      land_project_doc: {
        Args: {
          p_body: string
          p_gist: string
          p_kind: string
          p_landed_at: string
          p_path: string
          p_pr_updated_at: string
          p_pr_url: string
          p_ref: string
          p_session_id: string
          p_sha: string
          p_state: string
        }
        Returns: {
          action_items: Json
          attempts: number
          body: string | null
          created_at: string
          gist: string | null
          id: string
          item_id: string | null
          kind: string
          landed_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          needs_fetch: boolean
          path: string
          pr_updated_at: string | null
          pr_url: string | null
          project_id: string
          prompt_version: number | null
          read_at: string | null
          seen_at: string | null
          sent_action_items: string[]
          session_id: string | null
          sha: string | null
          state: string
          summarized_at: string | null
          summarizing_since: string | null
          summary_state: string
          title: string | null
          updated_since_seen: boolean
        }
        SetofOptions: {
          from: "*"
          to: "project_docs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      model_rates: { Args: { p_at: string; p_model: string }; Returns: Json }
      move_code_priority: {
        Args: { p_ref: string; p_to_top: boolean }
        Returns: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          created_at: string
          done_at: string | null
          epic_id: string
          factory_state: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url: string | null
          item_id: string
          lane: Database["public"]["Enums"]["code_lane"]
          priority: number
          priority_rev: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          requires_refinement: boolean
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "code_items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      move_code_priority_in_project: {
        Args: { p_ref: string; p_to_top: boolean }
        Returns: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          created_at: string
          done_at: string | null
          epic_id: string
          factory_state: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url: string | null
          item_id: string
          lane: Database["public"]["Enums"]["code_lane"]
          priority: number
          priority_rev: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          requires_refinement: boolean
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "code_items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      next_code_ref: { Args: { p_project: string }; Returns: number }
      project_doc_new_text: {
        Args: { p_gist: string; p_id: string; p_sha: string }
        Returns: {
          action_items: Json
          attempts: number
          body: string | null
          created_at: string
          gist: string | null
          id: string
          item_id: string | null
          kind: string
          landed_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          needs_fetch: boolean
          path: string
          pr_updated_at: string | null
          pr_url: string | null
          project_id: string
          prompt_version: number | null
          read_at: string | null
          seen_at: string | null
          sent_action_items: string[]
          session_id: string | null
          sha: string | null
          state: string
          summarized_at: string | null
          summarizing_since: string | null
          summary_state: string
          title: string | null
          updated_since_seen: boolean
        }
        SetofOptions: {
          from: "*"
          to: "project_docs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reader_sweep_text: {
        Args: { p_days?: number; p_limit?: number }
        Returns: number
      }
      record_code_session: {
        Args: { p_row: Json }
        Returns: {
          inserted: boolean
        }[]
      }
      respace_code_priorities: { Args: never; Returns: undefined }
      search_wiki_pages: {
        Args: { p_limit?: number; p_query: string }
        Returns: {
          path: string
          rank: number
          snippet: string
        }[]
      }
      send_doc_action_items: {
        Args: { p_doc_id: string; p_titles: string[] }
        Returns: Json
      }
      send_items_to_research: {
        Args: { p_ids: string[] }
        Returns: {
          account_key: string | null
          archived_at: string | null
          author: string | null
          canonical_url: string | null
          comm_message_id: string | null
          created_at: string
          feed_entry_id: string | null
          further_sent_instapaper: string[]
          further_sent_reader: string[]
          gist: string | null
          gmail_message_id: string | null
          headline: string | null
          html: string | null
          html_extracted: boolean
          id: string
          instapaper_bookmark_id: number | null
          instapaper_sent_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          opened_at: string | null
          overview: Json | null
          prompt_version: number | null
          publication_id: string | null
          received_at: string
          research_attempts: number
          research_brief: string | null
          research_delivered_at: string | null
          research_error: string | null
          research_fired_at: string | null
          research_session_url: string | null
          research_state: string | null
          rfc822_message_id: string | null
          site: string | null
          source: string
          summarize_attempts: number
          summarized_at: string | null
          summarizing_since: string | null
          summary_kind: string | null
          summary_kind_pick: string | null
          summary_state: string
          text: string | null
          text_swept_at: string | null
          title: string
          wiki_sent_evidence: string[]
          wiki_sent_ideas: string[]
          word_count: number
        }[]
        SetofOptions: {
          from: "*"
          to: "reader_posts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      send_items_to_wiki: { Args: { p_ids: string[] }; Returns: number }
      store_project_doc_text: {
        Args: {
          p_body: string
          p_gist: string
          p_id: string
          p_landed_at: string
          p_pr_updated_at: string
          p_sha: string
          p_state: string
        }
        Returns: {
          action_items: Json
          attempts: number
          body: string | null
          created_at: string
          gist: string | null
          id: string
          item_id: string | null
          kind: string
          landed_at: string | null
          last_error: string | null
          model: string | null
          model_called_at: string | null
          needs_fetch: boolean
          path: string
          pr_updated_at: string | null
          pr_url: string | null
          project_id: string
          prompt_version: number | null
          read_at: string | null
          seen_at: string | null
          sent_action_items: string[]
          session_id: string | null
          sha: string | null
          state: string
          summarized_at: string | null
          summarizing_since: string | null
          summary_state: string
          title: string | null
          updated_since_seen: boolean
        }
        SetofOptions: {
          from: "*"
          to: "project_docs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      swap_code_priority: {
        Args: { p_a: string; p_b: string }
        Returns: {
          blocked_from: Database["public"]["Enums"]["code_factory_state"] | null
          blocked_reason: string | null
          created_at: string
          done_at: string | null
          epic_id: string
          factory_state: Database["public"]["Enums"]["code_factory_state"]
          implementation_pr_url: string | null
          item_id: string
          lane: Database["public"]["Enums"]["code_lane"]
          priority: number
          priority_rev: number
          project_id: string
          ref: string
          ref_number: number
          refinement_pr_url: string | null
          requires_refinement: boolean
          spec_markdown: string | null
          spec_path: string | null
          spec_sha: string | null
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "code_items"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      today_alert_queue: {
        Args: { p_alert_time: string; p_now: string; p_zone: string }
        Returns: {
          account: string
          account_id: string
          account_kind: Database["public"]["Enums"]["comm_account_kind"]
          ask: string
          evening: string
          id: string
          received_at: string
          sender: string
          thread_key: string
          tier: Database["public"]["Enums"]["comm_tier"]
        }[]
      }
      top_of_project_priority: { Args: { p_project: string }; Returns: number }
      upsert_code_sessions: {
        Args: { p_rows: Json }
        Returns: {
          kept_recorded: number
          upserted: number
        }[]
      }
    }
    Enums: {
      code_factory_state:
        | "needs_refinement"
        | "in_refinement"
        | "ready_for_dev"
        | "in_development"
        | "in_agent_review"
        | "ready_for_review"
        | "done"
        | "blocked"
        | "abandoned"
      code_lane: "human" | "local"
      comm_account_kind: "gmail" | "imap" | "imessage"
      comm_tier: "asap" | "today" | "whenever" | "fyi"
      habit_day_status: "met" | "partial" | "missed" | "skipped"
      item_status: "active" | "completed"
      item_type:
        | "unclassified"
        | "task"
        | "code"
        | "knowledge"
        | "research"
        | "article"
      task_priority: "high" | "medium" | "low"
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
    Enums: {
      code_factory_state: [
        "needs_refinement",
        "in_refinement",
        "ready_for_dev",
        "in_development",
        "in_agent_review",
        "ready_for_review",
        "done",
        "blocked",
        "abandoned",
      ],
      code_lane: ["human", "local"],
      comm_account_kind: ["gmail", "imap", "imessage"],
      comm_tier: ["asap", "today", "whenever", "fyi"],
      habit_day_status: ["met", "partial", "missed", "skipped"],
      item_status: ["active", "completed"],
      item_type: [
        "unclassified",
        "task",
        "code",
        "knowledge",
        "research",
        "article",
      ],
      task_priority: ["high", "medium", "low"],
    },
  },
} as const
