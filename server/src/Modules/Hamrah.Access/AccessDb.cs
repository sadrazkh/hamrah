using Hamrah.Contracts;
using Hamrah.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Hamrah.Access;

public static class Registration
{
    public static void AddAccess(this IServiceCollection services)
    {
        services.AddOptions<SessionLimits>().Validate(o => o.Valid, "Invalid session limits.").ValidateOnStart();
        services.AddScoped<ClosureFence>();
        services.AddScoped<ICommitObserver>(sp => sp.GetRequiredService<ClosureFence>());
        services.AddScoped<IClosureRecovery, ClosureRecovery>();
        services.AddScoped<IClosureErasure, ClosureErasure>();
        services.AddScoped<IAccounts, Accounts>();
        services.AddScoped<ITelegram, Accounts>();
        services.AddScoped<ITelegramVoice, Accounts>();
        services.AddScoped<ITelegramRetention, TelegramRetention>();
        services.AddScoped<IAccountSuspension, Accounts>();
        services.AddScoped<IAccountRecovery, Accounts>();
        services.AddScoped<IGuestStore, GuestStore>();
        services.AddScoped<ISessionRetention, SessionRetention>();
        services.Register<AccessDb>("access");
        services.AddIdentityCore<AppUser>(o =>
        {
            o.Stores.SchemaVersion = IdentitySchemaVersions.Version3;
            o.SignIn.RequireConfirmedEmail = true;
            o.Password.RequiredLength = 15;
            o.Password.RequireDigit = o.Password.RequireLowercase = o.Password.RequireUppercase =
                o.Password.RequireNonAlphanumeric = false;
            o.Lockout.MaxFailedAccessAttempts = 5;
            o.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
        }).AddEntityFrameworkStores<AccessDb>();
        services.AddScoped<IAccessCommands, AccessCommands>();
    }
}

internal sealed class AppUser : IdentityUser<Guid>
{
    public bool TelegramOrigin { get; set; }
    public string DisplayName { get; set; } = "";
    public string Locale { get; set; } = "fa-IR";
    public string State { get; set; } = "active";
    public DateTimeOffset CreatedAt { get; set; }
    public Guid? ClosureCycle { get; set; }
    public long RevocationEpoch { get; set; }
    public Guid? EvidenceOperation { get; set; }
    public DateTimeOffset? ClosedAt { get; set; }
}

internal sealed record Workspace(Guid Id, string Name, string Kind, string TimeZone, string Calendar,
    string DisplayUnit, string Locale, DateTimeOffset? ArchivedAt, DateTimeOffset CreatedAt, long Version,
    DateTimeOffset UpdatedAt);
internal sealed record Membership(Guid WorkspaceId, Guid Id, Guid UserId, string Role, string State,
    DateTimeOffset JoinedAt, DateTimeOffset? EndedAt, DateTimeOffset CreatedAt);
internal sealed record Device(Guid Id, Guid UserId, string Platform, string Label,
    DateTimeOffset? LastSeenAt, DateTimeOffset? RevokedAt, DateTimeOffset CreatedAt);
internal sealed record Session(Guid Id, Guid UserId, Guid? DeviceId, string Channel, byte[] StampDigest,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, DateTimeOffset? RevokedAt)
{
    public string? Digest { get; set; }
    public DateTimeOffset? AccessUntil { get; set; }
    public DateTimeOffset? IdleUntil { get; set; }
    public string? RetryDigest { get; set; }
    public DateTimeOffset? RetryUntil { get; set; }
}
internal sealed record Grant(Guid Id, Guid SessionId, string Digest, DateTimeOffset IssuedAt,
    DateTimeOffset ExpiresAt)
{
    public DateTimeOffset? UsedAt { get; set; }
}
internal sealed record ClosureWork(Guid PrincipalId, Guid CycleId, Guid OperationId, Guid[] Workspaces, string TransactionId);

internal sealed record Challenge(Guid Id, string Purpose, string BindingDigest, DateTimeOffset ExpiresAt)
{
    public Guid? OwnerId { get; set; }
    public DateTimeOffset? UsedAt { get; set; }
}

internal sealed class TelegramRegistration
{
    public long Subject { get; set; }
    public long BotId { get; set; }
    public Guid? UserId { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public string? OfferDigest { get; set; }
    public long LastUpdate { get; set; }
    public string? AcceptedDigest { get; set; }
    public long? AcceptedUpdate { get; set; }
    public int Terms { get; set; }
}

// One pending clip per linked principal. The one-time command seals the clip reference or transcript, so the row
// alone reveals neither. The count outlives a link for the current day and limits the provider bill.
internal sealed class TelegramVoice
{
    public Guid UserId { get; set; }
    public DateOnly Day { get; set; }
    public int Used { get; set; }
    public string? State { get; set; }
    public string? SecretDigest { get; set; }
    public string? Binding { get; set; }
    public byte[]? Sealed { get; set; }
    public DateTimeOffset? ExpiresAt { get; set; }
}

internal sealed class TelegramPair
{
    public long? BotId { get; set; }
    public Guid UserId { get; set; }
    public Guid? SessionId { get; set; }
    public string? StartDigest { get; set; }
    public string? AnswerDigest { get; set; }
    public long? Subject { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? LinkedAt { get; set; }
    public long? MiniAuthDate { get; set; }
    public string? MiniDigest { get; set; }
    public DateTimeOffset? MiniExpiresAt { get; set; }
    public Guid? MiniId { get; set; }
    public string? MiniStamp { get; set; }
    public Guid? MiniWorkspace { get; set; }
    public DateTimeOffset? TodayEnabledAt { get; set; }
    public long? LastMessageId { get; set; }
    public DateTimeOffset? DraftsEnabledAt { get; set; }
    public long? LastDraftMessageId { get; set; }
    public string? DraftCards { get; set; }
    public int Attempts { get; set; }
}

internal sealed class AccessDb(DbContextOptions<AccessDb> options)
    : IdentityUserContext<AppUser, Guid>(options), IParticipant
{
    public DbContext Context => this;
    public int Order => 10;

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);
        builder.HasDefaultSchema("access");
        var enrollment = builder.Entity<TelegramRegistration>();
        enrollment.ToTable("telegram_registration", t => t.HasCheckConstraint("enrollment_valid",
            "bot_id > 0 AND subject > 0 AND last_update > 0 AND terms > 0 AND (user_id IS NULL OR offer_digest IS NULL)"));
        enrollment.HasKey(e => e.Subject);
        enrollment.Property(e => e.Subject).ValueGeneratedNever();
        enrollment.HasIndex(e => e.UserId).IsUnique();
        enrollment.HasIndex(e => e.ExpiresAt).HasFilter("user_id IS NULL");
        enrollment.HasOne<AppUser>().WithMany().HasForeignKey(e => e.UserId);
        var pair = builder.Entity<TelegramPair>();
        pair.ToTable("telegram_pair", t => t.HasCheckConstraint("telegram_state",
            "linked_at IS NULL OR (subject IS NOT NULL AND session_id IS NULL AND start_digest IS NULL AND answer_digest IS NULL)"));
        pair.HasKey(p => p.UserId);
        pair.HasOne<AppUser>().WithOne().HasForeignKey<TelegramPair>(p => p.UserId);
        pair.HasIndex(p => p.MiniDigest).IsUnique();
        pair.HasIndex(p => p.StartDigest).IsUnique();
        pair.HasIndex(p => p.Subject).HasFilter("linked_at IS NOT NULL").IsUnique();
        pair.HasIndex(p => p.ExpiresAt).HasFilter("linked_at IS NULL");
        var voice = builder.Entity<TelegramVoice>();
        voice.ToTable("telegram_voice", t => t.HasCheckConstraint("voice_state",
            "used >= 0 AND (state IS NULL AND secret_digest IS NULL AND binding IS NULL AND sealed IS NULL AND expires_at IS NULL " +
            "OR state IS NOT NULL AND state IN ('offered','sent','ready') AND secret_digest IS NOT NULL AND binding IS NOT NULL " +
            "AND expires_at IS NOT NULL AND (state = 'sent') = (sealed IS NULL))"));
        voice.HasKey(v => v.UserId);
        voice.HasOne<AppUser>().WithOne().HasForeignKey<TelegramVoice>(v => v.UserId);
        voice.HasIndex(v => v.ExpiresAt).HasFilter("expires_at IS NOT NULL");
        var import = builder.Entity<GuestSession>();
        import.ToTable("guest_session", t => t.HasCheckConstraint("guest_session_state",
            "state IN ('preview','approved','staged','completed','cancelled','expired') AND (state = 'staged' OR staging IS NULL)"));
        import.HasKey(g => g.Id);
        import.HasIndex(g => g.ExpiresAt).HasFilter("state IN ('preview','approved','staged')");
        import.HasOne<AppUser>().WithMany().HasForeignKey(g => g.OwnerId);
        import.HasOne<Workspace>().WithMany().HasForeignKey(g => g.WorkspaceId);
        var links = builder.Entity<GuestLink>();
        links.ToTable("guest_link");
        links.HasKey(l => new { l.WorkspaceId, l.SourceSpaceId, l.SourceId });
        links.HasOne<Workspace>().WithMany().HasForeignKey(l => l.WorkspaceId);
        var user = builder.Entity<AppUser>();
        user.ToTable("app_user");
        user.Property(u => u.TelegramOrigin).HasDefaultValue(false);
        user.Property(u => u.RevocationEpoch).HasDefaultValue(0L);
        user.Property(u => u.UserName).IsRequired();
        user.Property(u => u.NormalizedUserName).IsRequired();
        user.Property(u => u.SecurityStamp).IsRequired();
        user.Property(u => u.ConcurrencyStamp).IsRequired();
        user.HasIndex(u => u.NormalizedEmail).IsUnique().HasFilter("normalized_email IS NOT NULL");
        builder.Entity<IdentityUserClaim<Guid>>().ToTable("user_claim");
        builder.Entity<IdentityUserToken<Guid>>().ToTable("user_token");
        builder.Entity<IdentityUserPasskey<Guid>>().ToTable("passkey");
        builder.Entity<IdentityUserPasskey<Guid>>().ComplexProperty(p => p.Data).ToJson("data");
        var login = builder.Entity<IdentityUserLogin<Guid>>();
        login.ToTable("identity");
        login.Property<Guid>("Id").HasDefaultValueSql("uuidv7()");
        login.HasIndex("Id").IsUnique();
        login.Property<DateTimeOffset>("CreatedAt").HasDefaultValueSql("CURRENT_TIMESTAMP");
        login.Property<DateTimeOffset?>("VerifiedAt");
        login.Property<DateTimeOffset?>("RevokedAt");

        var workspace = builder.Entity<Workspace>();
        workspace.ToTable("workspace", t => t.HasCheckConstraint("personal_workspace", "kind = 'personal' AND version > 0"));
        workspace.Property(w => w.Version).IsConcurrencyToken();
        var member = builder.Entity<Membership>();
        member.ToTable("membership", t => t.HasCheckConstraint("owner_only",
            "role = 'owner' AND ((state = 'active' AND ended_at IS NULL) OR (state = 'ended' AND ended_at IS NOT NULL))"));
        member.HasKey(m => new { m.WorkspaceId, m.Id });
        member.HasIndex(m => new { m.WorkspaceId, m.UserId }).IsUnique();
        member.HasIndex(m => m.WorkspaceId).IsUnique().HasFilter("state = 'active' AND role = 'owner'");
        member.HasOne<Workspace>().WithMany().HasForeignKey(m => m.WorkspaceId);
        member.HasOne<AppUser>().WithMany().HasForeignKey(m => m.UserId);

        var device = builder.Entity<Device>();
        device.ToTable("device");
        device.HasOne<AppUser>().WithMany().HasForeignKey(d => d.UserId);
        device.HasAlternateKey(d => new { d.UserId, d.Id });
        var session = builder.Entity<Session>();
        session.ToTable("auth_session", t => t.HasCheckConstraint("valid_session",
            "expires_at > created_at AND octet_length(stamp_digest) = 32"));
        session.HasOne<AppUser>().WithMany().HasForeignKey(s => s.UserId);
        session.HasOne<Device>().WithMany().HasForeignKey(s => new { s.UserId, s.DeviceId })
            .HasPrincipalKey(d => new { d.UserId, d.Id });
        session.HasIndex(s => new { s.UserId, s.RevokedAt });
        session.HasIndex(s => s.ExpiresAt);
        session.HasIndex(s => s.Digest).IsUnique();
        var grant = builder.Entity<Grant>();
        grant.ToTable("refresh_grant");
        grant.HasIndex(g => g.Digest).IsUnique();
        grant.HasOne<Session>().WithMany().HasForeignKey(g => g.SessionId);
        var work = builder.Entity<ClosureWork>();
        work.ToTable("closure_work");
        work.HasKey(w => w.PrincipalId);
        work.Property(w => w.PrincipalId).ValueGeneratedNever();
        var challenge = builder.Entity<Challenge>();
        challenge.HasIndex(c => c.OwnerId);
        challenge.ToTable("auth_challenge");
        challenge.HasIndex(c => c.BindingDigest).IsUnique();
        challenge.HasIndex(c => c.ExpiresAt);

        foreach (var type in builder.Model.GetEntityTypes().Where(t => !t.IsOwned()))
            foreach (var key in type.GetForeignKeys()) key.DeleteBehavior = DeleteBehavior.NoAction;
        builder.UseColumnNames();
        login.Property(l => l.LoginProvider).HasColumnName("provider");
        login.Property(l => l.ProviderKey).HasColumnName("subject");
    }
}
