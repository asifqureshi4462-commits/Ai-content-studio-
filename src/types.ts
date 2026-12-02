export type NavSection =
  | 'dashboard'
  | 'analytics'
  | 'problems'
  | 'topics'
  | 'video-studio'
  | 'seo-studio'
  | 'thumbnail-studio'
  | 'calendar'
  | 'publishing'
  | 'competitors'
  | 'notifications'
  | 'ai-providers'
  | 'settings';

export type SocialPlatform = 'youtube' | 'instagram' | 'facebook';
export type StudioLanguage = 'English' | 'Hindi' | 'Hinglish';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: string;
  twoFactorEnabled: boolean;
  preferredLanguage: StudioLanguage;
  timezone: string;
}

export interface AuthStatus {
  ownerClaimed: boolean;
  envPasscodeConfigured: boolean;
  registrationOpen: boolean;
  twoFactorRequired: boolean;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export interface SocialPlatformEntry {
  platform: SocialPlatform;
  credentialsConfigured: boolean;
  missingEnvVars: string[];
  redirectUri: string;
  account: {
    id: number;
    account_name: string;
    handle: string | null;
    follower_count: number;
    status: 'connected' | 'expired' | 'disconnected' | 'error';
    health_message: string | null;
    last_synced_at: string | null;
  } | null;
}

export interface ContentProject {
  id: number;
  title: string;
  topic: string | null;
  language: string;
  target_platforms: string;
  status: string;
  created_at: string;
  asset: {
    id: number;
    original_filename: string;
    stored_filename: string;
    mime_type: string;
    file_size_bytes: number;
    duration_sec: number | null;
    width: number | null;
    height: number | null;
    fps: number | null;
    codec: string | null;
    frames_json: string | null;
    thumbnail_filename: string | null;
    thumbnail_width: number | null;
    thumbnail_height: number | null;
    thumbnail_alt_text: string | null;
  } | null;
  analysis: {
    id: number;
    transcript: string | null;
    actual_topic: string | null;
    spoken_summary: string | null;
    hook_quality: string | null;
    content_structure: string | null;
    main_value: string | null;
    ending_cta: string | null;
    audience_relevance: string | null;
    thumbnail_relevance: string | null;
    model_used: string | null;
  } | null;
  seo: SeoMetadataItem[];
}

export interface SeoMetadataItem {
  id: number;
  project_id: number;
  platform: SocialPlatform;
  language: string;
  title: string | null;
  description: string;
  keywords_json: string | null;
  tags_json: string | null;
  hashtags_json: string | null;
  pinned_comment: string | null;
  cta: string | null;
  thumbnail_suggestion: string | null;
  social_links: string | null;
  engagement_suggestion: string | null;
  quality_checks_json: string | null;
  updated_at: string;
}

export interface GlobalSearchProject {
  id: number;
  title: string;
  topic: string | null;
  language: string;
  target_platforms: string;
  status: string;
  updated_at: string;
}

export interface GlobalSearchTopic {
  id: number;
  title: string;
  platform: string;
  priority: string;
  status: string;
  language: string;
  summary: string;
  created_at: string;
  topicKind: 'recommendation' | 'deep_research';
}

export interface GlobalSearchTask {
  id: string;
  taskKind: 'publish_job' | 'calendar_slot' | 'problem';
  targetSection: NavSection;
  projectId: number | null;
  title: string;
  subtitle: string;
  status: string;
}

export interface GlobalSearchCompetitor {
  id: number;
  channel_name: string;
  platform: string;
  profile_url: string;
}

export interface GlobalSearchResponse {
  query: string;
  projects: GlobalSearchProject[];
  topics: GlobalSearchTopic[];
  tasks: GlobalSearchTask[];
  competitors: GlobalSearchCompetitor[];
}
