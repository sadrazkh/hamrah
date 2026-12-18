using Hamrah.Contracts;

namespace Hamrah.Workflows;

// Called only after authorization. Creating a space never imports guest content.
public sealed class CreateWorkspace(ICommandTransaction transaction, IAccessCommands access, ISyncCommands sync,
    TimeProvider clock)
{
    public async Task<WorkspaceResult> Execute(Guid ownerId, string name, string locale, CancellationToken ct)
    {
        if (ownerId == Guid.Empty || string.IsNullOrWhiteSpace(name) || name.Trim().Length > 120 ||
            locale is not ("fa-IR" or "en"))
            throw new ArgumentException("Invalid workspace.");
        var space = new NewWorkspace(Guid.CreateVersion7(), ownerId, name.Trim(), locale, clock.GetUtcNow());
        var epoch = Guid.CreateVersion7();
        await transaction.Execute(async token =>
        {
            await access.AddPersonalSpace(space, token);
            sync.Start(space, epoch);
        }, ct);
        return new(space.Id, epoch);
    }
}
