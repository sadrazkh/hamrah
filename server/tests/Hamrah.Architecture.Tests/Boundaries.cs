using System.Xml.Linq;
using Hamrah.Host.Controllers;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Hamrah.Architecture.Tests;

public class Boundaries
{
    private static bool Allowed(string from, string to) => from switch
    {
        "Contracts" => false,
        "Workflows" or "Persistence" => to == "Contracts",
        "Host" => true,
        _ => to is "Contracts" or "Persistence"
    };

    [Fact]
    public void ProjectReferencesPointInwards()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null && !File.Exists(Path.Combine(dir.FullName, "Hamrah.slnx"))) dir = dir.Parent;
        Assert.NotNull(dir);
        foreach (var path in Directory.GetFiles(Path.Combine(dir.FullName, "src"), "*.csproj", SearchOption.AllDirectories))
        {
            var from = Path.GetFileNameWithoutExtension(path).Replace("Hamrah.", "");
            var doc = XDocument.Load(path);
            foreach (var reference in doc.Descendants("ProjectReference"))
            {
                var to = Path.GetFileNameWithoutExtension(reference.Attribute("Include")!.Value).Replace("Hamrah.", "");
                Assert.True(Allowed(from, to), $"{from} -> {to}");
            }
            if (from is "Contracts" or "Workflows") Assert.Empty(doc.Descendants("PackageReference"));
        }
    }

    private static bool Forbidden(Type type) => typeof(DbContext).IsAssignableFrom(type)
        || type.Namespace?.StartsWith("Hamrah.Persistence", StringComparison.Ordinal) == true
        || type.Namespace?.StartsWith("Npgsql", StringComparison.Ordinal) == true
        || type.GetGenericArguments().Any(Forbidden);

    [Fact]
    public void ControllersAndWorkersDoNotReceiveDatabaseDependencies()
    {
        var types = typeof(HealthController).Assembly.GetTypes()
            .Where(t => typeof(ControllerBase).IsAssignableFrom(t) ||
                typeof(Microsoft.Extensions.Hosting.IHostedService).IsAssignableFrom(t));
        foreach (var type in types)
            foreach (var p in type.GetConstructors().SelectMany(c => c.GetParameters()))
                Assert.False(Forbidden(p.ParameterType), $"{type.FullName} -> {p.ParameterType.FullName}");
    }

    [Fact]
    public void GuardRejectsWrongDirectionAndContext()
    {
        Assert.False(Allowed("Finance", "Planning"));
        Assert.False(Allowed("Workflows", "Access"));
        Assert.True(Forbidden(typeof(DbContext)));
    }
}
