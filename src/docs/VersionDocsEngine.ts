/**
 * VersionDocsEngine - Version-aware documentation and style guide hover provider
 */

import * as vscode from 'vscode'
import { ProjectEnvironment } from '../environment/EnvironmentDetector'

export interface DocEntry {
  keyword: string
  title: string
  railsVersionMin?: number
  summary: string
  guideUrl: string
  example?: string
}

export class VersionDocsEngine implements vscode.HoverProvider {
  private docs: Map<string, DocEntry> = new Map()

  constructor() {
    this.initDocs()
  }

  private initDocs(): void {
    const entries: DocEntry[] = [
      {
        keyword: 'has_many',
        title: 'ActiveRecord Association: has_many',
        summary: 'Specifies a one-to-many association. Supports `:through`, `:dependent`, and `:foreign_key`.',
        guideUrl: 'https://guides.rubyonrails.org/association_basics.html#the-has-many-association',
        example: 'has_many :comments, dependent: :destroy',
      },
      {
        keyword: 'belongs_to',
        title: 'ActiveRecord Association: belongs_to',
        summary: 'Specifies a one-to-one association to another class. In Rails 5+, `belongs_to` validates presence by default unless `optional: true`.',
        guideUrl: 'https://guides.rubyonrails.org/association_basics.html#the-belongs-to-association',
        example: 'belongs_to :user, optional: true',
      },
      {
        keyword: 'turbo_stream',
        title: 'Hotwire Turbo Stream Action',
        railsVersionMin: 7,
        summary: 'Delivers asynchronous DOM updates over WebSockets or HTTP responses (`append`, `prepend`, `replace`, `update`, `remove`).',
        guideUrl: 'https://turbo.hotwired.dev/handbook/streams',
        example: 'turbo_stream.replace "cart_summary", partial: "cart/summary"',
      },
      {
        keyword: 'before_action',
        title: 'ActionController Filter: before_action',
        summary: 'Appends a callback before every action execution. Replaced `before_filter` in Rails 5.0+.',
        guideUrl: 'https://guides.rubyonrails.org/action_controller_overview.html#filters',
        example: 'before_action :set_user, only: [:show, :edit, :update]',
      },
      {
        keyword: 'delegate',
        title: 'Module#delegate (Law of Demeter Helper)',
        summary: 'Provides `delegate` class method to easily expose contained methods without violating Law of Demeter.',
        guideUrl: 'https://api.rubyonrails.org/classes/Module.html#method-i-delegate',
        example: 'delegate :street, :city, to: :address, prefix: true',
      },
      {
        keyword: 'has_one',
        title: 'ActiveRecord Association: has_one',
        summary: 'Declares a one-to-one association where the foreign key lives on the target model.',
        guideUrl: 'https://guides.rubyonrails.org/association_basics.html#the-has-one-association',
        example: 'has_one :profile, dependent: :destroy',
      },
      {
        keyword: 'validates',
        title: 'ActiveModel Validation: validates',
        summary: 'Declares declarative validations for attributes (presence, length, uniqueness, format, comparison).',
        guideUrl: 'https://guides.rubyonrails.org/active_record_validations.html',
        example: 'validates :email, presence: true, uniqueness: true',
      },
      {
        keyword: 'scope',
        title: 'ActiveRecord Query Scope: scope',
        summary: 'Defines a reusable, chainable ActiveRecord::Relation query class method on a model.',
        guideUrl: 'https://guides.rubyonrails.org/active_record_querying.html#scopes',
        example: 'scope :recent, -> { order(created_at: :desc) }',
      },
      {
        keyword: 'normalizes',
        title: 'ActiveRecord Attribute Normalization: normalizes',
        railsVersionMin: 7.1,
        summary: 'Normalizes attribute values on assignment and query conditions (Rails 7.1+).',
        guideUrl: 'https://api.rubyonrails.org/classes/ActiveRecord/Normalization/ClassMethods.html#method-i-normalizes',
        example: 'normalizes :email, with: ->(email) { email.strip.downcase }',
      },
      {
        keyword: 'generates_token_for',
        title: 'ActiveRecord Signed Purpose Tokens: generates_token_for',
        railsVersionMin: 7.1,
        summary: 'Generates and verifies expiring, purpose-scoped tokens bound to model state (Rails 7.1+).',
        guideUrl: 'https://api.rubyonrails.org/classes/ActiveRecord/TokenFor/ClassMethods.html#method-i-generates_token_for',
        example: 'generates_token_for :password_reset, expires_in: 15.minutes',
      },
      {
        keyword: 'broadcasts_to',
        title: 'Turbo Streams Model Broadcasts: broadcasts_to',
        railsVersionMin: 7,
        summary: 'Broadcasts create/update/destroy Turbo Stream updates automatically over Action Cable / Solid Cable.',
        guideUrl: 'https://api.rubyonrails.org/classes/Turbo/Broadcastable/ClassMethods.html',
        example: 'broadcasts_to ->(message) { [message.room, :messages] }',
      },
      {
        keyword: 'turbo_frame_tag',
        title: 'Hotwire Turbo Frame Helper: turbo_frame_tag',
        railsVersionMin: 7,
        summary: 'Renders a `<turbo-frame>` element scoping navigation and form submissions to a page fragment.',
        guideUrl: 'https://turbo.hotwired.dev/handbook/frames',
        example: '<%= turbo_frame_tag dom_id(@post) do %>...<% end %>',
      },
      {
        keyword: 'perform_later',
        title: 'ActiveJob Asynchronous Enqueue: perform_later',
        summary: 'Enqueues a background job onto the configured queue adapter (such as Solid Queue in Rails 8).',
        guideUrl: 'https://guides.rubyonrails.org/active_job_basics.html',
        example: 'SendDigestJob.perform_later(user.id)',
      },
      {
        keyword: 'Current',
        title: 'ActiveSupport::CurrentAttributes',
        summary: 'Provides thread- and fiber-isolated per-request attributes reset automatically around requests and jobs.',
        guideUrl: 'https://api.rubyonrails.org/classes/ActiveSupport/CurrentAttributes.html',
        example: 'class Current < ActiveSupport::CurrentAttributes; attribute :user; end',
      },
    ]

    for (const e of entries) {
      this.docs.set(e.keyword.toLowerCase(), e)
    }
  }

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): vscode.ProviderResult<vscode.Hover> {
    const range = document.getWordRangeAtPosition(position)
    if (!range) {return null}

    const word = document.getText(range)
    const entry = this.docs.get(word.toLowerCase())
    if (!entry) {return null}

    const md = new vscode.MarkdownString()
    md.isTrusted = true
    md.appendMarkdown(`### 📖 RailsForge Docs: \`${entry.title}\`\n\n`)
    md.appendMarkdown(`${entry.summary}\n\n`)
    if (entry.example) {
      md.appendMarkdown(`\`\`\`ruby\n${entry.example}\n\`\`\`\n\n`)
    }
    md.appendMarkdown(
      `[📚 Official Guide](${entry.guideUrl}) | [🧭 Reference Apps](https://rubyonrails.org/docs/reference-apps) | [💎 Ruby Style Guide](https://rubystyle.guide/)`,
    )

    return new vscode.Hover(md, range)
  }

  getDoc(topic: string, _env?: ProjectEnvironment): DocEntry | undefined {
    return this.docs.get(topic.trim().toLowerCase())
  }
}
