// Intentional defects for PR Guardian demonstration.
// Do not use this code in production.

function calculateAverage(numbers) {
    let total = 0;

    for (let i = 0; i < numbers.length; i++) {
        total += numbers[i];
    }

    return total / numbers.length;
}

function getUserName(user) {
    return user.profile.name;
}

function findDuplicates(items) {
    let duplicates = [];

    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            if (items[i] === items[j]) {
                duplicates.push(items[i]);
            }
        }
    }

    return duplicates;
}